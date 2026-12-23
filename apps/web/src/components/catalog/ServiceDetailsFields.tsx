import type { ServiceContent } from "@event-management/contracts/catalog";
import {
  SERVICE_CATEGORIES,
  type ServiceCategory,
} from "@event-management/contracts/catalog-service-terms";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { FormField, Input, Select, Tabs, Textarea } from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  serviceTermsFieldErrors,
  type ServiceTermsDraft,
} from "../../lib/utils/catalog/service-terms";
import { EventTypeField } from "./EventTypeField";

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

const PROVIDER_LABELS = {
  in_house: "In-house",
  supplier: "Supplier",
} as const;

const numberOrNull = (value: string) =>
  value === "" ? null : Number(value);

const minorOrNull = (value: string) =>
  value === "" ? null : pesosToCentavos(Number(value));

const minorInput = (value: number | null | undefined) =>
  value == null ? "" : String(centavosToPesos(value));

function TermsFields({
  content,
  onChange,
  errors,
}: {
  content: ServiceContent;
  onChange: (content: ServiceContent) => void;
  errors: Record<string, string>;
}) {
  const terms: ServiceTermsDraft = {
    pricingMode: content.pricingMode ?? "base_excess",
    basePriceMinor: content.basePriceMinor ?? null,
    includedPax: content.includedPax ?? null,
    includedMinutes: content.includedMinutes ?? null,
    extraPaxRateMinor: content.extraPaxRateMinor ?? null,
    extraHourRateMinor: content.extraHourRateMinor ?? null,
    maximumPax: content.maximumPax ?? null,
    maximumMinutes: content.maximumMinutes ?? null,
  };

  const setTerms = (patch: Partial<ServiceTermsDraft>) =>
    onChange({ ...content, ...patch });

  const baseExcess = terms.pricingMode === "base_excess";

  return (
    <>
      <div className="full catalog-options">
        <span>Pricing</span>
        <Tabs
          variant="segmented"
          aria-label="Pricing mode"
          active={terms.pricingMode}
          items={[
            { value: "fixed", label: "Fixed price" },
            { value: "base_excess", label: "Base + excess" },
          ]}
          onChange={(mode) =>
            setTerms({ pricingMode: mode as ServiceTermsDraft["pricingMode"] })
          }
        />
      </div>
      <FormField
        label="Base price (PHP) *"
        description={
          baseExcess
            ? "Charged once, before any excess guests or time."
            : "Charged once per booking."
        }
        error={errors.basePriceMinor}
      >
        {(field) => (
          <Input
            {...field}
            required
            type="number"
            min="0"
            step="0.01"
            value={minorInput(terms.basePriceMinor)}
            onChange={(event) =>
              setTerms({ basePriceMinor: minorOrNull(event.target.value) })
            }
          />
        )}
      </FormField>
      {baseExcess && (
        <>
          <FormField label="Included pax">
            {(field) => (
              <Input
                {...field}
                type="number"
                min="1"
                step="1"
                value={terms.includedPax ?? ""}
                onChange={(event) =>
                  setTerms({ includedPax: numberOrNull(event.target.value) })
                }
              />
            )}
          </FormField>
          <FormField label="Included minutes">
            {(field) => (
              <Input
                {...field}
                type="number"
                min="1"
                step="1"
                value={terms.includedMinutes ?? ""}
                onChange={(event) =>
                  setTerms({
                    includedMinutes: numberOrNull(event.target.value),
                  })
                }
              />
            )}
          </FormField>
          <FormField
            label="Excess pax rate (PHP)"
            error={errors.extraPaxRateMinor}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                min="0"
                step="0.01"
                value={minorInput(terms.extraPaxRateMinor)}
                onChange={(event) =>
                  setTerms({
                    extraPaxRateMinor: minorOrNull(event.target.value),
                  })
                }
              />
            )}
          </FormField>
          <FormField
            label="Excess hour rate (PHP)"
            error={errors.extraHourRateMinor}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                min="0"
                step="0.01"
                value={minorInput(terms.extraHourRateMinor)}
                onChange={(event) =>
                  setTerms({
                    extraHourRateMinor: minorOrNull(event.target.value),
                  })
                }
              />
            )}
          </FormField>
        </>
      )}
      <FormField label="Maximum pax" error={errors.maximumPax}>
        {(field) => (
          <Input
            {...field}
            type="number"
            min="1"
            step="1"
            value={terms.maximumPax ?? ""}
            onChange={(event) =>
              setTerms({ maximumPax: numberOrNull(event.target.value) })
            }
          />
        )}
      </FormField>
      <FormField label="Maximum minutes" error={errors.maximumMinutes}>
        {(field) => (
          <Input
            {...field}
            type="number"
            min="1"
            step="1"
            value={terms.maximumMinutes ?? ""}
            onChange={(event) =>
              setTerms({ maximumMinutes: numberOrNull(event.target.value) })
            }
          />
        )}
      </FormField>
      {terms.maximumPax != null && terms.maximumMinutes != null && (
        <p className="full pe-field-note">
          The service ends when whichever maximum is reached first.
        </p>
      )}
    </>
  );
}

export function ServiceDetailsFields({
  content,
  onChange,
}: {
  content: ServiceContent;
  onChange: (content: ServiceContent) => void;
}) {
  const errors = serviceTermsFieldErrors(content);

  return (
    <div className="form-grid">
      <FormField label="Category">
        {(field) => (
          <Select
            {...field}
            value={content.category ?? ""}
            onChange={(event) =>
              onChange({
                ...content,
                category: (event.target.value || null) as ServiceCategory | null,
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
              onChange({
                ...content,
                providerType: event.target.value as "in_house" | "supplier",
              })
            }
          >
            {Object.entries(PROVIDER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField label="Available quantity">
        {(field) => (
          <Input
            {...field}
            type="number"
            min="1"
            step="1"
            value={content.availableQuantity ?? ""}
            onChange={(event) =>
              onChange({
                ...content,
                availableQuantity: numberOrNull(event.target.value),
              })
            }
          />
        )}
      </FormField>
      <FormField
        label="Available unit"
        description="e.g. items, staff, vehicles"
        error={errors.availableUnit}
      >
        {(field) => (
          <Input
            {...field}
            maxLength={100}
            value={content.availableUnit ?? ""}
            onChange={(event) =>
              onChange({
                ...content,
                availableUnit: event.target.value || null,
              })
            }
          />
        )}
      </FormField>
      <FormField label="Minimum lead days">
        {(field) => (
          <Input
            {...field}
            type="number"
            min="0"
            step="1"
            value={content.minimumLeadDays ?? ""}
            onChange={(event) =>
              onChange({
                ...content,
                minimumLeadDays:
                  event.target.value === ""
                    ? undefined
                    : Number(event.target.value),
              })
            }
          />
        )}
      </FormField>
      <TermsFields content={content} onChange={onChange} errors={errors} />
      <FormField className="full" label="Description *">
        {(field) => (
          <Textarea
            {...field}
            required
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            value={content.description}
            onChange={(event) =>
              onChange({ ...content, description: event.target.value })
            }
          />
        )}
      </FormField>
      <EventTypeField
        allowNull
        options
        value={content.eventType ?? null}
        onChange={(eventType) => onChange({ ...content, eventType })}
      />
    </div>
  );
}
