import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  Badge,
  Button,
  FormField,
  Input,
  InputGroup,
  Tabs,
  Textarea,
} from "@event-management/ui";
import type {
  AdminVenue,
  VenueInput,
} from "@event-management/contracts/organizer-catalog";
import type { HouseRule } from "@event-management/contracts/catalog-service-terms";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import {
  getVenueEventLimit,
  saveAdminVenue,
  setVenueEventLimit,
} from "../../../../lib/data/catalog/organizer-catalog";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../../../lib/utils/formatting/money";
import { useGallery } from "../../../../lib/services/catalog/use-gallery";
import { VenueDetail } from "../../../catalog/CatalogContent";
import { CatalogPhotosField } from "../../../catalog/CatalogPhotosField";
import { CatalogStudioEditor } from "../../../catalog/CatalogStudioEditor";
import { RowTools } from "../../../catalog/PackageContentsFields";
import { useWriteAccess } from "../subscription/write-access";
import { VenuePinPicker } from "./VenuePinPicker";

type VenueDraft = Omit<VenueInput, "maxGuests"> & {
  maxGuests: number | null;
  /** Set only once the organizer changes it. Blank (null) means no limit. */
  eventLimit?: number | null;
  picking?: boolean;
};

const positive = (value: number | null | undefined) =>
  value == null ||
  (Number.isInteger(value) && value > 0 && value <= 2147483647);

const nonNegative = (value: number | null | undefined) =>
  value == null || (Number.isInteger(value) && value >= 0);

function validateVenue(draft: VenueDraft) {
  if (!draft.name.trim()) return "Enter a venue name.";

  if (!draft.description.trim()) return "Enter a description.";

  if (!positive(draft.fixedPricePesos))
    return "Price must be a positive whole peso amount within the allowed range.";

  if (draft.maxGuests == null || !positive(draft.maxGuests))
    return "Capacity must be a positive whole number within the allowed range.";

  if (!positive(draft.includedMinutes))
    return "Included time must be more than zero.";

  if (!nonNegative(draft.overtimeRateMinor))
    return "Overtime rate must be zero or more.";

  if (!nonNegative(draft.setupMinutes) || !nonNegative(draft.cleanupMinutes))
    return "Setup and cleanup must be whole minutes, zero or more.";

  if (
    draft.eventLimit != null &&
    (!Number.isInteger(draft.eventLimit) ||
      draft.eventLimit < 1 ||
      draft.eventLimit > 2147483647)
  )
    return "Events at the same time must be a whole number, 1 or more.";

  if (
    draft.houseRules?.some(({ title, rule }) => !title.trim() || !rule.trim())
  )
    return "Every house rule needs a title and a rule.";
}

function NumberField({
  label,
  value,
  onChange,
  unit,
  leading,
  step = "1",
  description,
  disabled,
}: {
  label: string;
  value: number | string;
  onChange: (value: number | null) => void;
  unit?: string;
  leading?: ReactNode;
  step?: string;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <FormField label={label} description={description}>
      {(field) => (
        <InputGroup
          leading={leading}
          trailing={unit ? <span>{unit}</span> : undefined}
        >
          <Input
            {...field}
            disabled={disabled}
            variant="plain"
            type="number"
            min="0"
            step={step}
            value={value}
            onChange={(event) =>
              onChange(
                event.target.value === "" ? null : Number(event.target.value),
              )
            }
          />
        </InputGroup>
      )}
    </FormField>
  );
}

function HouseRulesFields({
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

  const update = (index: number, patch: Partial<HouseRule>) =>
    onChange(
      rules.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  return (
    <>
      <div className="pes-add">
        <Button
          variant="secondary"
          icon="plus"
          onClick={() => onChange([...rules, { title: "", rule: "" }])}
        >
          Add rule
        </Button>
      </div>
      {rules.length > 0 && (
        <ul className="pes-rows">
          {rules.map((rule, index) => (
            <li className="pes-row pes-rule" key={index}>
              <div className="pes-rule-fields">
                <FormField label="Title">
                  {(field) => (
                    <Input
                      {...field}
                      maxLength={200}
                      placeholder="e.g. Curfew"
                      value={rule.title}
                      onChange={(event) =>
                        update(index, { title: event.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Rule">
                  {(field) => (
                    <Input
                      {...field}
                      maxLength={2000}
                      placeholder="What customers must follow"
                      value={rule.rule}
                      onChange={(event) =>
                        update(index, { rule: event.target.value })
                      }
                    />
                  )}
                </FormField>
              </div>
              <RowTools
                name={`rule ${index + 1}`}
                index={index}
                count={rules.length}
                onMove={(to) => move(index, to)}
                onRemove={() => onChange(rules.filter((_, i) => i !== index))}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function VenueFields({
  draft,
  change,
  photos,
  organizerSlug,
  savedLimit,
  limitError,
  onRetryLimit,
}: {
  draft: VenueDraft;
  change: (draft: VenueDraft) => void;
  photos: ReactNode;
  organizerSlug: string;
  /** Undefined until the saved limit has loaded. */
  savedLimit: number | null | undefined;
  limitError: boolean;
  onRetryLimit: () => void;
}) {
  const set = (patch: Partial<VenueDraft>) => change({ ...draft, ...patch });
  const limit = draft.eventLimit === undefined ? savedLimit : draft.eventLimit;

  return (
    <>
      <section className="pes-section">
        <h3>Venue details</h3>
        <div className="form-grid">
          <FormField label="Venue name">
            {(field) => (
              <Input
                {...field}
                data-editor-name
                maxLength={MAX_CATALOG_TEXT_LENGTH}
                value={draft.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            )}
          </FormField>
          <NumberField
            label="Guest capacity"
            unit="guests"
            value={draft.maxGuests ?? ""}
            onChange={(maxGuests) => set({ maxGuests })}
          />
          <div className="full venue-address">
            <FormField label="Address">
              {(field) => (
                <Input
                  {...field}
                  maxLength={MAX_CATALOG_TEXT_LENGTH}
                  value={draft.location ?? ""}
                  onChange={(event) =>
                    set({
                      location: event.target.value || null,
                      locationPin: null,
                      locationConfirmed: undefined,
                      picking: undefined,
                    })
                  }
                />
              )}
            </FormField>
            {draft.picking ? (
              <Button
                variant="secondary"
                onClick={() => set({ picking: undefined })}
              >
                Cancel pin
              </Button>
            ) : (
              <Button
                variant="secondary"
                icon={draft.locationPin ? "location" : "search"}
                disabled={!draft.location?.trim()}
                onClick={() => set({ picking: true })}
              >
                {draft.locationPin ? "Edit pin" : "Find on map"}
              </Button>
            )}
          </div>
          {draft.picking && draft.location ? (
            <VenuePinPicker
              organizerSlug={organizerSlug}
              address={draft.location.trim()}
              initialPin={draft.locationPin ?? null}
              onConfirm={(locationPin) =>
                set({
                  locationPin,
                  locationConfirmed: true,
                  picking: undefined,
                })
              }
            />
          ) : draft.locationPin ? (
            <div className="full" role="status">
              <Badge tone="success">Location confirmed</Badge>
            </div>
          ) : null}
          <FormField className="full" label="Description">
            {(field) => (
              <Textarea
                {...field}
                rows={3}
                maxLength={MAX_CATALOG_TEXT_LENGTH}
                value={draft.description}
                onChange={(event) => set({ description: event.target.value })}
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
              onChange={(value) => set({ published: value === "published" })}
            />
          </div>
        </div>
      </section>
      <section className="pes-section">
        <h3>Rates &amp; timing</h3>
        <div className="form-grid">
          <NumberField
            label="Venue rate"
            leading={<span>₱</span>}
            value={draft.fixedPricePesos ?? ""}
            onChange={(fixedPricePesos) => set({ fixedPricePesos })}
          />
          <NumberField
            label="Included time"
            unit="hours"
            step="0.5"
            value={
              draft.includedMinutes == null ? "" : draft.includedMinutes / 60
            }
            onChange={(hours) =>
              set({
                includedMinutes: hours === null ? null : Math.round(hours * 60),
              })
            }
          />
          <div className="full">
            <NumberField
              label="Overtime per hour"
              leading={<span>₱</span>}
              step="0.01"
              value={
                draft.overtimeRateMinor == null
                  ? ""
                  : centavosToPesos(draft.overtimeRateMinor)
              }
              onChange={(pesos) =>
                set({
                  overtimeRateMinor:
                    pesos === null ? null : pesosToCentavos(pesos),
                })
              }
            />
          </div>
          <NumberField
            label="Setup before event"
            unit="minutes"
            value={draft.setupMinutes ?? ""}
            onChange={(setupMinutes) => set({ setupMinutes })}
          />
          <NumberField
            label="Cleanup after event"
            unit="minutes"
            value={draft.cleanupMinutes ?? ""}
            onChange={(cleanupMinutes) => set({ cleanupMinutes })}
          />
          <div className="full">
            <NumberField
              label="Events at the same time"
              description={
                <>
                  How many events this venue can host at once. Setup and cleanup
                  time count. This is separate from the guest limit.
                  {limit === null &&
                    " No limit set. Customers can book this venue even when another event is using it."}
                </>
              }
              disabled={savedLimit === undefined}
              value={limit ?? ""}
              onChange={(value) =>
                set({
                  eventLimit: value === savedLimit ? undefined : value,
                })
              }
            />
            {limitError && (
              <div role="alert">
                <p>Could not load the event limit.</p>
                <Button variant="secondary" onClick={onRetryLimit}>
                  Retry
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
      <section className="pes-section">
        <h3>House rules</h3>
        <HouseRulesFields
          rules={draft.houseRules ?? []}
          onChange={(houseRules) => set({ houseRules })}
        />
      </section>
      <section className="pes-section">
        <h3>Venue photos</h3>
        {photos}
      </section>
    </>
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
  const [initial] = useState<VenueDraft>(() => ({
    name: venue?.name ?? "",
    description: venue?.description ?? "",
    location: venue?.location ?? null,
    locationPin: venue?.locationPin ?? null,
    maxGuests: venue?.maxGuests ?? null,
    fixedPricePesos: venue?.fixedPricePesos ?? null,
    includedMinutes: venue?.includedMinutes ?? undefined,
    overtimeRateMinor: venue?.overtimeRateMinor ?? undefined,
    setupMinutes: venue?.setupMinutes ?? undefined,
    cleanupMinutes: venue?.cleanupMinutes ?? undefined,
    houseRules: venue?.houseRules ?? [],
    published: Boolean(venue?.publishedAt),
  }));

  // The editor copies `initial` once, so the loaded limit is kept beside it.
  const [savedLimit, setSavedLimit] = useState<number | null | undefined>(
    venue ? undefined : null,
  );
  const [limitError, setLimitError] = useState(false);
  const [limitAttempt, setLimitAttempt] = useState(0);
  // Kept when only the limit fails, so a retry updates the same venue.
  const savedVenue = useRef<AdminVenue>(undefined);
  const venueId = venue?.id;

  useEffect(() => {
    if (!venueId) return;

    let active = true;
    setLimitError(false);
    getVenueEventLimit(organizerSlug, venueId).then(
      ({ maxSimultaneousEvents }) => {
        if (active) setSavedLimit(maxSimultaneousEvents);
      },
      () => {
        if (active) setLimitError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [organizerSlug, venueId, limitAttempt]);

  const gallery = useGallery(venue, organizerSlug);
  const { manageBlocked } = useWriteAccess();

  return (
    <CatalogStudioEditor<VenueDraft>
      blockedReason={manageBlocked}
      entity="venue"
      isNew={!venue}
      initial={initial}
      gallery={gallery}
      badge={
        <Badge tone={venue?.publishedAt ? "success" : "neutral"}>
          {venue?.publishedAt ? "Published" : "Draft"}
        </Badge>
      }
      // A venue saved without its limit must still show up in the list.
      onClose={() => (savedVenue.current ? onSaved() : onClose())}
      onSaved={onSaved}
      savePending={(draft) => !!draft.picking}
      validate={(draft) => {
        const problem = validateVenue(draft);

        if (problem) return problem;

        const unchangedPublished =
          initial.published &&
          (draft.location?.trim() || null) ===
            (initial.location?.trim() || null);

        if (
          !draft.locationPin &&
          (initial.locationPin || (draft.published && !unchangedPublished))
        )
          return "Enter the venue address and confirm the location on the map.";

        if (!venue && !gallery.coverId) return "Add at least one photo.";
      }}
      onSave={async ({ picking: _picking, eventLimit, ...draft }) => {
        if (draft.maxGuests == null) throw new Error("Enter a venue capacity.");
        const target = savedVenue.current ?? venue;
        const result = await saveAdminVenue(
          organizerSlug,
          {
            ...draft,
            maxGuests: draft.maxGuests,
            thumbnailMediaId: gallery.mediaId,
            ...(gallery.galleryMediaIds
              ? { galleryMediaIds: gallery.galleryMediaIds }
              : {}),
            location: draft.location?.trim() || null,
          },
          target
            ? { id: target.id, expectedUpdatedAt: target.updatedAt }
            : undefined,
        );
        savedVenue.current = result;
        // The venue now uses these photos, so closing must not delete them.
        gallery.finish();

        if (eventLimit === undefined) return;

        try {
          await setVenueEventLimit(organizerSlug, result.id, eventLimit);
        } catch {
          throw new Error(
            "The venue was saved, but the event limit was not. Try again.",
          );
        }
      }}
      renderFields={(draft, setDraft) => (
        <VenueFields
          organizerSlug={organizerSlug}
          draft={draft}
          change={setDraft}
          savedLimit={savedLimit}
          limitError={limitError}
          onRetryLimit={() => setLimitAttempt((attempt) => attempt + 1)}
          photos={<CatalogPhotosField gallery={gallery} name={draft.name} />}
        />
      )}
      renderPreview={(draft) => (
        <VenueDetail
          preview
          showMapRecenter={false}
          item={{ ...draft, ...gallery.preview }}
        />
      )}
    />
  );
}
