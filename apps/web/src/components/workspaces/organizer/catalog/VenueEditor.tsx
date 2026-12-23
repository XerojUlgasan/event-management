import { useState } from "react";
import {
  Badge,
  Button,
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
import type { HouseRule } from "@event-management/contracts/catalog-service-terms";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { saveAdminVenue } from "../../../../lib/data/catalog/organizer-catalog";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../../../lib/utils/formatting/money";
import { capacityLabel } from "../../../../lib/utils/catalog/organizer-catalog";
import { resolveSections } from "../../../catalog/CatalogContent";
import { useThumbnail } from "../../../../lib/services/catalog/use-thumbnail";
import { newCatalogSection } from "../../../catalog/catalog-section-utils";
import { CatalogStudioEditor } from "../../../catalog/CatalogStudioEditor";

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

  if (
    draft.includedMinutes != null &&
    (!Number.isInteger(draft.includedMinutes) || draft.includedMinutes < 1)
  )
    return "Included minutes must be a positive whole number.";

  if (
    draft.overtimeRateMinor != null &&
    (!Number.isInteger(draft.overtimeRateMinor) ||
      draft.overtimeRateMinor < 0)
  )
    return "Overtime rate must be a non-negative whole number of centavos.";
}

const minorInput = (value: number | null | undefined) =>
  value == null ? "" : String(centavosToPesos(value));

const minorValue = (value: string) =>
  value === "" ? null : pesosToCentavos(Number(value));

function HouseRulesEditor({
  rules,
  onChange,
}: {
  rules: HouseRule[];
  onChange: (rules: HouseRule[]) => void;
}) {
  const move = (from: number, to: number) => {
    const next = [...rules];
    const [rule] = next.splice(from, 1);
    next.splice(to, 0, rule);
    onChange(next);
  };

  return (
    <div className="pe-contents-section">
      <h3>House rules</h3>
      <p className="pe-field-note">
        Ordered rules shown on the public venue page.
      </p>
      {rules.length > 0 && (
        <ul className="pe-inclusions">
          {rules.map((rule, index) => (
            <li className="pe-inclusion" key={index}>
              <div className="pe-inclusion-tools">
                <Button
                  variant="secondary"
                  aria-label="Move rule up"
                  disabled={index === 0}
                  onClick={() => move(index, index - 1)}
                >
                  ↑
                </Button>
                <Button
                  variant="secondary"
                  aria-label="Move rule down"
                  disabled={index === rules.length - 1}
                  onClick={() => move(index, index + 1)}
                >
                  ↓
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  icon="trash"
                  aria-label="Remove rule"
                  onClick={() =>
                    onChange(rules.filter((_, i) => i !== index))
                  }
                />
              </div>
              <div className="pe-inclusion-fields">
                <FormField label="Title">
                  {(field) => (
                    <Input
                      {...field}
                      required
                      maxLength={200}
                      placeholder="e.g. Noise curfew"
                      value={rule.title}
                      onChange={(event) =>
                        onChange(
                          rules.map((item, i) =>
                            i === index
                              ? { ...item, title: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                  )}
                </FormField>
                <FormField label="Rule" className="pe-inclusion-note">
                  {(field) => (
                    <Input
                      {...field}
                      required
                      maxLength={2000}
                      placeholder="What customers must follow"
                      value={rule.rule}
                      onChange={(event) =>
                        onChange(
                          rules.map((item, i) =>
                            i === index
                              ? { ...item, rule: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                  )}
                </FormField>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        icon="plus"
        onClick={() => onChange([...rules, { title: "", rule: "" }])}
      >
        Add house rule
      </Button>
    </div>
  );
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
      <FormField label="Included minutes">
        {(field) => (
          <Input
            {...field}
            type="number"
            min={1}
            step={1}
            value={draft.includedMinutes ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                includedMinutes:
                  event.target.value === "" ? null : event.target.valueAsNumber,
              })
            }
          />
        )}
      </FormField>
      <FormField
        label="Overtime rate (PHP / hour)"
        description="Charged per hour beyond the included minutes."
      >
        {(field) => (
          <Input
            {...field}
            type="number"
            min="0"
            step="0.01"
            value={minorInput(draft.overtimeRateMinor)}
            onChange={(event) =>
              change({
                ...draft,
                overtimeRateMinor: minorValue(event.target.value),
              })
            }
          />
        )}
      </FormField>
      <FormField label="Setup buffer (minutes)">
        {(field) => (
          <Input
            {...field}
            type="number"
            min={0}
            step={1}
            value={draft.setupMinutes ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                setupMinutes:
                  event.target.value === "" ? null : event.target.valueAsNumber,
              })
            }
          />
        )}
      </FormField>
      <FormField label="Cleanup buffer (minutes)">
        {(field) => (
          <Input
            {...field}
            type="number"
            min={0}
            step={1}
            value={draft.cleanupMinutes ?? ""}
            onChange={(event) =>
              change({
                ...draft,
                cleanupMinutes:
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
    includedMinutes: venue?.includedMinutes ?? undefined,
    overtimeRateMinor: venue?.overtimeRateMinor ?? undefined,
    setupMinutes: venue?.setupMinutes ?? undefined,
    cleanupMinutes: venue?.cleanupMinutes ?? undefined,
    houseRules: venue?.houseRules ?? [],
    published: Boolean(venue?.publishedAt),
    sections: venue?.sections.length ? venue.sections : [newCatalogSection()],
  }));

  const thumbnail = useThumbnail(venue?.imageUrl, organizerSlug);

  return (
    <CatalogStudioEditor<VenueInput>
      entity="venue"
      title="Venue"
      saveLabel="Save venue"
      initial={initial}
      thumbnail={thumbnail}
      nameBadge={(draft) => (
        <Badge tone={draft.published ? "success" : "neutral"}>
          {draft.published ? "Published on save" : "Draft"}
        </Badge>
      )}
      onClose={onClose}
      onSaved={onSaved}
      validate={validateVenue}
      onSave={async (draft) => {
        await saveAdminVenue(
          organizerSlug,
          {
            ...draft,
            thumbnailMediaId: thumbnail.mediaId,
            location: draft.location?.trim() || null,
          },
          venue ? { id: venue.id, expectedUpdatedAt: venue.updatedAt } : undefined,
        );
      }}
      renderFields={(draft, setDraft) => (
        <>
          {venueFields(draft, (next) => setDraft(next))}
          <HouseRulesEditor
            rules={draft.houseRules ?? []}
            onChange={(rules) => setDraft({ ...draft, houseRules: rules })}
          />
        </>
      )}
      renderPreview={(draft) => {
        const capacity = capacityLabel(draft.maxGuests);

        return (
          <CatalogCanvas>
            <div className="catalog-detail-intro">
              <h2>{draft.name}</h2>
              <p>{draft.description}</p>
              {draft.location && <p>{draft.location}</p>}
              {capacity && <p>{capacity}</p>}
              {draft.fixedPricePesos != null && (
                <p>
                  ₱{draft.fixedPricePesos.toLocaleString("en-PH")} per event day
                </p>
              )}

            </div>
            <CatalogSections sections={resolveSections(draft.sections)} />
          </CatalogCanvas>
        );
      }}
    />
  );
}
