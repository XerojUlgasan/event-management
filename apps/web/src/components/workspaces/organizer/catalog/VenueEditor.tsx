import { useState } from "react";
import {
  Badge,
  CatalogCanvas,
  CatalogSections,
  FormField,
  Input,
  Tabs,
  Textarea,
} from "@event-management/ui";
import type {
  AdminVenue,
  VenueInput,
} from "@event-management/contracts/organizer-catalog";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { saveAdminVenue } from "../../../../lib/data/catalog/organizer-catalog";
import { priceLabel } from "../../../../lib/utils/formatting/money";
import { capacityLabel } from "../../../../lib/utils/catalog/organizer-catalog";
import { CatalogCard } from "../../../catalog/CatalogCard";
import { resolveSections } from "../../../catalog/CatalogContent";
import { useThumbnail } from "../../../../lib/services/catalog/use-thumbnail";
import {
  CatalogEditor,
  newCatalogSection,
} from "../../../catalog/CatalogEditor";

function validateVenue(draft: VenueInput) {
  if (!draft.name.trim()) return "Enter a venue name.";

  if (!draft.description.trim()) return "Enter a description.";

  if (
    draft.fixedPricePesos != null &&
    (!Number.isInteger(draft.fixedPricePesos) ||
      draft.fixedPricePesos < 1 ||
      draft.fixedPricePesos > 2147483647)
  )
    return "Price must be a positive whole peso amount within the allowed range.";

  if (
    draft.maxGuests !== null &&
    (!Number.isInteger(draft.maxGuests) ||
      draft.maxGuests < 1 ||
      draft.maxGuests > 2147483647)
  )
    return "Capacity must be a positive whole number within the allowed range.";
}

function venueFields(draft: VenueInput, change: (draft: VenueInput) => void) {
  return (
    <div className="form-grid">
      <FormField className="full" label="Description *">
        {(field) => (
          <Textarea
            {...field}
            required
            rows={3}
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            value={draft.description}
            onChange={(event) =>
              change({ ...draft, description: event.target.value })
            }
          />
        )}
      </FormField>
      <FormField label="Location">
        {(field) => (
          <Input
            {...field}
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            value={draft.location ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                location: event.target.value || null,
              })
            }
          />
        )}
      </FormField>
      <FormField label="Capacity">
        {(field) => (
          <Input
            {...field}
            type="number"
            min={1}
            max={2147483647}
            step={1}
            value={draft.maxGuests ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                maxGuests:
                  event.target.value === "" ? null : event.target.valueAsNumber,
              })
            }
          />
        )}
      </FormField>
      <FormField
        label="Fixed price (PHP)"
        description="Whole pesos charged once per assigned event day."
      >
        {(field) => (
          <Input
            {...field}
            type="number"
            min={1}
            max={2147483647}
            step={1}
            value={draft.fixedPricePesos ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                fixedPricePesos:
                  event.target.value === "" ? null : event.target.valueAsNumber,
              })
            }
          />
        )}
      </FormField>
      <div className="full catalog-options">
        <span>Visibility</span>
        <Tabs
          variant="segmented"
          aria-label="Visibility"
          active={draft.published ? "published" : "draft"}
          items={[
            { value: "draft", label: "Draft" },
            { value: "published", label: "Published" },
          ]}
          onChange={(value) =>
            change({ ...draft, published: value === "published" })
          }
        />
      </div>
    </div>
  );
}

function venuePriceLabel(price: VenueInput["fixedPricePesos"]) {
  return price != null ? priceLabel({ amountMinor: price * 100 }) : undefined;
}

function venueCardMetadata(draft: VenueInput) {
  return [
    { label: "Location", value: draft.location },
    { label: "Capacity", value: capacityLabel(draft.maxGuests) },
    { label: "Price", value: venuePriceLabel(draft.fixedPricePesos) },
  ];
}

export function VenueEditor({
  organizerSlug,
  venue,
  onClose,
  onSaved,
}: {
  organizerSlug: string;
  venue?: AdminVenue;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [initial] = useState<VenueInput>(() => ({
    name: venue?.name ?? "",
    description: venue?.description ?? "",
    location: venue?.location ?? null,
    maxGuests: venue?.maxGuests ?? null,
    fixedPricePesos: venue?.fixedPricePesos ?? null,
    published: Boolean(venue?.publishedAt),
    sections: venue?.sections.length ? venue.sections : [newCatalogSection()],
  }));

  const thumbnail = useThumbnail(venue?.imageUrl, organizerSlug);

  return (
    <CatalogEditor
      entity="venue"
      thumbnail={thumbnail}
      setupMetadata={
        venue
          ? undefined
          : (draft) =>
              venueCardMetadata(draft).map(({ label, value }) => ({
                label,
                value: value || "—",
              }))
      }
      organizerSlug={organizerSlug}
      initial={initial}
      saveLabel="Save venue"
      nameBadge={(draft) => (
        <Badge tone={draft.published ? "success" : "neutral"}>
          {draft.published ? "Published on save" : "Draft"}
        </Badge>
      )}
      onClose={onClose}
      onSaved={onSaved}
      validate={validateVenue}
      validateCanvas={(draft) =>
        draft.published &&
        !draft.sections.some(({ widgets }) =>
          widgets.some(({ type }) => type === "photo"),
        )
          ? "Add a photo before publishing this venue."
          : undefined
      }
      onSave={async (draft) => {
        await saveAdminVenue(
          organizerSlug,
          {
            ...draft,
            thumbnailMediaId: thumbnail.mediaId,
            location: draft.location?.trim() || null,
          },
          venue
            ? { id: venue.id, expectedUpdatedAt: venue.updatedAt }
            : undefined,
        );
      }}
      renderDetails={venueFields}
      renderPreview={(draft, mode) => {
        if (mode === "card") {
          return (
            <CatalogCard
              title={draft.name}
              description={draft.description}
              image={thumbnail.previewUrl ?? undefined}
              eyebrow="Venue"
              metadata={venueCardMetadata(draft).filter(({ value }) => value)}
            />
          );
        }

        const capacity = capacityLabel(draft.maxGuests);
        const price = venuePriceLabel(draft.fixedPricePesos);

        return (
          <CatalogCanvas>
            <div className="catalog-detail-intro">
              <h2>{draft.name}</h2>
              <p>{draft.description}</p>
              {draft.location && <p>{draft.location}</p>}
              {capacity && <p>{capacity}</p>}
              {price && <p>{price}</p>}
            </div>
            <CatalogSections sections={resolveSections(draft.sections)} />
          </CatalogCanvas>
        );
      }}
    />
  );
}
