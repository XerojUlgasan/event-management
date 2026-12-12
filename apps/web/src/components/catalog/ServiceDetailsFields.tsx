import type {
  ServiceContent,
  ServicePricing,
} from "@event-management/contracts/catalog";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { FormField, Input, Textarea, Tabs } from "@event-management/ui";
import { EventTypeField } from "./EventTypeField";

export function ServiceDetailsFields({
  content,
  onChange,
}: {
  content: ServiceContent;
  onChange: (content: ServiceContent) => void;
}) {
  return (
    <div className="form-grid">
      <ServicePricingFields content={content} onChange={onChange} chooseMode />
      <FormField className="full" label="Description *">
        {(field) => (
          <Textarea
            {...field}
            required
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            value={content.description}
            onChange={(e) =>
              onChange({ ...content, description: e.target.value })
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

export function ServicePricingFields<T extends ServicePricing>({
  content,
  onChange,
  chooseMode = false,
}: {
  chooseMode?: boolean;
  content: T;
  onChange: (content: T) => void;
}) {
  const fixed =
    content.fixedPricePesos != null || content.includedHours != null;
  const requirePair = chooseMode && fixed;

  return (
    <>
      {chooseMode && (
        <div className="full catalog-options">
          <span>Pricing</span>
          <Tabs
            variant="segmented"
            aria-label="Pricing"
            active={fixed ? "fixed" : "hourly"}
            items={[
              { value: "hourly", label: "Hourly" },
              { value: "fixed", label: "Fixed + extra hours" },
            ]}
            onChange={(mode) => {
              if ((mode === "fixed") === fixed) return;

              onChange({
                ...content,
                fixedPricePesos: mode === "fixed" ? 0 : null,
                includedHours: null,
              });
            }}
          />
        </div>
      )}
      {(!chooseMode || fixed) && (
        <>
          <FormField
            label={
              requirePair || content.includedHours != null
                ? "Fixed price (PHP) *"
                : "Fixed price (PHP)"
            }
            description={
              chooseMode
                ? undefined
                : "Optional. Leave this and included hours blank for hourly-only pricing."
            }
          >
            {(field) => (
              <Input
                {...field}
                required={requirePair || content.includedHours != null}
                type="number"
                min="1"
                max="2147483647"
                step="1"
                value={
                  chooseMode && !content.fixedPricePesos
                    ? ""
                    : (content.fixedPricePesos ?? "")
                }
                onChange={(e) =>
                  onChange({
                    ...content,
                    fixedPricePesos:
                      e.target.value === ""
                        ? chooseMode
                          ? 0
                          : null
                        : Number(e.target.value),
                  })
                }
              />
            )}
          </FormField>
          <FormField
            label={
              requirePair || content.fixedPricePesos != null
                ? "Included hours *"
                : "Included hours"
            }
            description={
              chooseMode ? undefined : "Whole hours covered by the fixed price."
            }
          >
            {(field) => (
              <Input
                {...field}
                required={requirePair || content.fixedPricePesos != null}
                type="number"
                min="1"
                max="2147483647"
                step="1"
                value={content.includedHours ?? ""}
                onChange={(e) =>
                  onChange({
                    ...content,
                    includedHours:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            )}
          </FormField>
        </>
      )}
      <FormField
        className="full"
        label={fixed ? "Excess hourly rate (PHP) *" : "Hourly rate (PHP) *"}
        description={
          chooseMode
            ? undefined
            : fixed
              ? "Charged for each additional hour."
              : "Enter whole pesos. A rate is required."
        }
      >
        {(field) => (
          <Input
            {...field}
            required
            type="number"
            min="1"
            max="2147483647"
            step="1"
            value={content.hourlyRatePesos ?? ""}
            onChange={(e) =>
              onChange({
                ...content,
                hourlyRatePesos:
                  e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        )}
      </FormField>
    </>
  );
}
