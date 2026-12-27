import type { ReactNode } from "react";
import type { ServiceContent } from "@event-management/contracts/catalog";
import {
  EVENT_TYPE_LABELS,
  EVENT_TYPES,
  type EventType,
} from "@event-management/contracts/catalog-filters";
import {
  SERVICE_CATEGORIES,
  type ServiceCategory,
} from "@event-management/contracts/catalog-service-terms";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import {
  FormField,
  Input,
  InputGroup,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  serviceTerms,
  serviceTermsFieldErrors,
} from "../../lib/utils/catalog/service-terms";

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  catering: "Catering",
  hosting: "Hosting",
  photography: "Photography",
  videography: "Videography",
  decoration: "Decoration",
  entertainment: "Entertainment",
  makeup: "Makeup",
  attire: "Attire",
  transport: "Transport",
  audio_visual: "Audio & visual",
  planning: "Planning",
  other: "Other",
};

const UNIT_OPTIONS = ["Teams", "Units", "Items", "Staff"];

export type PricingType = "fixed" | "pax" | "hour" | "both";

export type ServiceDraft = ServiceContent & { pricingChoice?: PricingType };

type Change = (content: ServiceDraft) => void;

const numberOrNull = (value: string) => (value === "" ? null : Number(value));

/** The pricing unit a base-plus-excess service is described in. */
export const baseExcessUnit = (
  content: ServiceDraft,
): "pax" | "hour" | "both" =>
  content.pricingChoice === "both" ||
  (content.includedPax != null && content.includedMinutes != null)
    ? "both"
    : (content.rateUnit ??
      (content.includedPax == null &&
      content.extraPaxRateMinor == null &&
      (content.includedMinutes != null || content.extraHourRateMinor != null)
        ? "hour"
        : "pax"));

function NumberField({
  label,
  value,
  onChange,
  error,
  unit,
  money = false,
  hours = false,
  min = 1,
  placeholder,
}: {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  error?: ReactNode;
  unit?: string;
  /** Edits centavos as pesos. */
  money?: boolean;
  /** Edits minutes as hours. */
  hours?: boolean;
  min?: number;
  placeholder?: string;
}) {
  const shown =
    value == null
      ? ""
      : money
        ? centavosToPesos(value)
        : hours
          ? value / 60
          : value;

  return (
    <FormField label={label} error={error}>
      {(field) => (
        <InputGroup
          leading={money ? <span>₱</span> : undefined}
          trailing={unit ? <span>{unit}</span> : undefined}
        >
          <Input
            {...field}
            variant="plain"
            type="number"
            min={money ? 0 : hours ? 0 : min}
            step={money ? "0.01" : hours ? "0.5" : "1"}
            placeholder={placeholder}
            value={shown}
            onChange={(event) => {
              const next = numberOrNull(event.target.value);

              onChange(
                next === null
                  ? null
                  : money
                    ? pesosToCentavos(next)
                    : hours
                      ? Math.round(next * 60)
                      : next,
              );
            }}
          />
        </InputGroup>
      )}
    </FormField>
  );
}

function PricingFields({
  content,
  onChange,
}: {
  content: ServiceDraft;
  onChange: Change;
}) {
  const errors = serviceTermsFieldErrors(content);
  const mode = content.pricingMode ?? "base_excess";
  const unit =
    mode === "base_excess"
      ? baseExcessUnit(content)
      : (content.rateUnit ?? "pax");
  const type: PricingType = mode === "fixed" ? "fixed" : unit;

  const set = (patch: Partial<ServiceDraft>) =>
    onChange({ ...content, ...patch });

  const choose = (nextType: PricingType, charge: "rate" | "base_excess") => {
    if (nextType === "fixed") return set({ pricingMode: "fixed" });

    set({
      pricingMode: charge,
      pricingChoice: nextType,
      rateUnit: nextType === "both" ? null : nextType,
      // The other unit's amounts would keep affecting a base-plus-excess price.
      ...(charge === "base_excess"
        ? nextType === "both"
          ? {}
          : nextType === "pax"
            ? { includedMinutes: null, extraHourRateMinor: null }
            : { includedPax: null, extraPaxRateMinor: null }
        : {}),
    });
  };

  const terms = serviceTerms(content);
  const excess = mode === "base_excess";

  return (
    <div className="form-grid">
      <FormField label="Pricing type">
        {(field) => (
          <Select
            {...field}
            value={type}
            onChange={(event) =>
              choose(
                event.target.value as PricingType,
                mode === "base_excess" ? "base_excess" : "rate",
              )
            }
          >
            <option value="fixed">Fixed</option>
            <option value="pax">Per pax</option>
            <option value="hour">Per hour</option>
            {mode === "base_excess" && (
              <option value="both">Per pax and hour</option>
            )}
          </Select>
        )}
      </FormField>
      {type !== "fixed" && (
        <FormField label="How to charge">
          {(field) => (
            <Select
              {...field}
              value={excess ? "base_excess" : "rate"}
              onChange={(event) =>
                choose(
                  type === "both" && event.target.value === "rate"
                    ? "pax"
                    : type,
                  event.target.value as "rate" | "base_excess",
                )
              }
            >
              <option value="rate">Rate only</option>
              <option value="base_excess">Base + excess</option>
            </Select>
          )}
        </FormField>
      )}
      <NumberField
        money
        label={
          mode === "rate"
            ? `Rate per ${unit === "pax" ? "pax" : "hour"}`
            : excess
              ? "Base price"
              : "Price per booking"
        }
        value={content.basePriceMinor}
        error={errors.basePriceMinor}
        onChange={(basePriceMinor) => set({ basePriceMinor })}
      />
      {excess &&
        (unit === "pax" || unit === "both" || terms.includedPax != null) && (
          <>
            <NumberField
              label="Included pax"
              unit="guests"
              value={content.includedPax}
              error={errors.includedPax}
              onChange={(includedPax) => set({ includedPax })}
            />
            <NumberField
              money
              label="Excess rate per guest"
              value={content.extraPaxRateMinor}
              error={errors.extraPaxRateMinor}
              onChange={(extraPaxRateMinor) => set({ extraPaxRateMinor })}
            />
          </>
        )}
      {excess &&
        (unit === "hour" ||
          unit === "both" ||
          terms.includedMinutes != null) && (
          <>
            <NumberField
              hours
              label="Included time"
              unit="hours"
              value={content.includedMinutes}
              error={errors.includedMinutes}
              onChange={(includedMinutes) => set({ includedMinutes })}
            />
            <NumberField
              money
              label="Excess rate per hour"
              value={content.extraHourRateMinor}
              error={errors.extraHourRateMinor}
              onChange={(extraHourRateMinor) => set({ extraHourRateMinor })}
            />
          </>
        )}
      {mode === "rate" && unit === "pax" && (
        <NumberField
          label="Minimum pax"
          unit="guests"
          placeholder="Optional"
          value={content.minimumPax}
          onChange={(minimumPax) => set({ minimumPax })}
        />
      )}
      <NumberField
        label="Maximum pax"
        unit="guests"
        placeholder="Optional"
        value={content.maximumPax}
        error={errors.maximumPax}
        onChange={(maximumPax) => set({ maximumPax })}
      />
      <NumberField
        hours
        label="Maximum time"
        unit="hours"
        placeholder="Optional"
        value={content.maximumMinutes}
        error={errors.maximumMinutes}
        onChange={(maximumMinutes) => set({ maximumMinutes })}
      />
      {content.maximumPax != null && content.maximumMinutes != null && (
        <p className="full pe-field-note">
          The service ends when whichever maximum is reached first.
        </p>
      )}
    </div>
  );
}

export function ServiceDetailsFields({
  content,
  onChange,
  photos,
}: {
  content: ServiceDraft;
  onChange: Change;
  photos: ReactNode;
}) {
  const errors = serviceTermsFieldErrors(content);

  const set = (patch: Partial<ServiceContent>) =>
    onChange({ ...content, ...patch });

  const unit = content.availableUnit ?? "";

  return (
    <>
      <section className="pes-section">
        <h3>Service details</h3>
        <div className="form-grid">
          <FormField className="full" label="Service name">
            {(field) => (
              <Input
                {...field}
                data-editor-name
                value={content.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            )}
          </FormField>
          <FormField label="Category">
            {(field) => (
              <Select
                {...field}
                value={content.category ?? ""}
                onChange={(event) =>
                  set({
                    category: (event.target.value ||
                      null) as ServiceCategory | null,
                  })
                }
              >
                <option value="">Uncategorized</option>
                {SERVICE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABELS[category]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField label="Provider">
            {(field) => (
              <Select
                {...field}
                value={content.providerType ?? "in_house"}
                onChange={(event) =>
                  set({
                    providerType: event.target.value as "in_house" | "supplier",
                  })
                }
              >
                <option value="in_house">In-house</option>
                <option value="supplier">Supplier</option>
              </Select>
            )}
          </FormField>
          <FormField label="Event type">
            {(field) => (
              <Select
                {...field}
                value={content.eventType ?? ""}
                onChange={(event) =>
                  set({
                    eventType: (event.target.value || null) as EventType | null,
                  })
                }
              >
                <option value="">No event type</option>
                {EVENT_TYPES.map((eventType) => (
                  <option key={eventType} value={eventType}>
                    {EVENT_TYPE_LABELS[eventType]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField className="full" label="Description">
            {(field) => (
              <Textarea
                {...field}
                maxLength={MAX_CATALOG_TEXT_LENGTH}
                value={content.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            )}
          </FormField>
        </div>
      </section>
      <section className="pes-section">
        <h3>Pricing</h3>
        <PricingFields content={content} onChange={onChange} />
      </section>
      <section className="pes-section">
        <h3>Availability</h3>
        <div className="form-grid">
          <NumberField
            label="Available quantity"
            value={content.availableQuantity}
            onChange={(availableQuantity) => set({ availableQuantity })}
          />
          <FormField label="Teams or units" error={errors.availableUnit}>
            {(field) => (
              <Select
                {...field}
                value={unit}
                onChange={(event) =>
                  set({ availableUnit: event.target.value || null })
                }
              >
                <option value="">Not set</option>
                {(!unit || UNIT_OPTIONS.includes(unit)
                  ? UNIT_OPTIONS
                  : [unit, ...UNIT_OPTIONS]
                ).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="full">
            <NumberField
              min={0}
              label="Minimum booking lead time"
              unit="days"
              value={content.minimumLeadDays}
              onChange={(days) => set({ minimumLeadDays: days ?? undefined })}
            />
          </div>
        </div>
      </section>
      <section className="pes-section">
        <h3>Service photos</h3>
        {photos}
      </section>
    </>
  );
}
