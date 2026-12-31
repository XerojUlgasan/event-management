import type { ReactNode } from "react";
import type { ServiceContent } from "@event-management/contracts/catalog";
import { FormField, Input, InputGroup, Select } from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { serviceTermsFieldErrors } from "../../lib/utils/catalog/service-terms";
import type {
  PricingDraft,
  PricingType,
} from "../../lib/utils/catalog/package-service-settings";

export type ServiceDraft = ServiceContent & { pricingChoice?: PricingType };

const numberOrNull = (value: string) => (value === "" ? null : Number(value));

/** The pricing unit a base-plus-excess service is described in. */
export const baseExcessUnit = (
  content: PricingDraft,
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

export function NumberField({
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

export function PricingFields<T extends PricingDraft>({
  content,
  onChange,
  errors: errorsOverride,
  hideExtraPaxRate = false,
  hideExtraHourRate = false,
  packageCustom = false,
}: {
  content: T;
  onChange: (content: T) => void;
  errors?: Record<string, string | undefined>;
  hideExtraPaxRate?: boolean;
  hideExtraHourRate?: boolean;
  packageCustom?: boolean;
}) {
  const errors = errorsOverride ?? serviceTermsFieldErrors(content);
  const mode = packageCustom
    ? "base_excess"
    : (content.pricingMode ?? "base_excess");
  const unit =
    mode === "base_excess"
      ? baseExcessUnit(content)
      : (content.rateUnit ?? "pax");
  const type: PricingType = mode === "fixed" ? "fixed" : unit;

  const set = (patch: PricingDraft) => onChange({ ...content, ...patch });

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
            <option value="fixed" disabled={packageCustom}>
              Fixed
            </option>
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
              disabled={packageCustom || type === "both"}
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
              <option value="rate" disabled={packageCustom}>
                Rate only
              </option>
              <option value="base_excess">Base + excess</option>
            </Select>
          )}
        </FormField>
      )}
      {!packageCustom && (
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
      )}
      {packageCustom && (
        <ServiceAllowanceFields
          content={content}
          errors={errors}
          onChange={onChange}
          hideExtraPaxRate={hideExtraPaxRate}
          hideExtraHourRate={hideExtraHourRate}
        />
      )}
    </div>
  );
}

/** Keep each allowance paired with its own rate even if the other rate is unavailable. */
export function ServiceAllowanceFields<T extends PricingDraft>({
  content,
  onChange,
  errors,
  hideExtraPaxRate,
  hideExtraHourRate,
}: {
  content: T;
  onChange: (content: T) => void;
  errors: Record<string, string | undefined>;
  hideExtraPaxRate?: boolean;
  hideExtraHourRate?: boolean;
}) {
  const unit = baseExcessUnit(content);

  const set = (patch: PricingDraft) => onChange({ ...content, ...patch });

  return (
    <>
      {unit !== "hour" && (
        <div className="form-grid full">
          <NumberField
            label="Included pax"
            unit="guests"
            value={content.includedPax}
            error={errors.includedPax}
            onChange={(includedPax) => set({ includedPax })}
          />
          {!hideExtraPaxRate && (
            <NumberField
              money
              label="Excess rate per guest"
              value={content.extraPaxRateMinor}
              error={errors.extraPaxRateMinor}
              onChange={(extraPaxRateMinor) => set({ extraPaxRateMinor })}
            />
          )}
        </div>
      )}
      {unit !== "pax" && (
        <div className="form-grid full">
          <NumberField
            hours
            label="Included time"
            unit="hours"
            value={content.includedMinutes}
            error={errors.includedMinutes}
            onChange={(includedMinutes) => set({ includedMinutes })}
          />
          {!hideExtraHourRate && (
            <NumberField
              money
              label="Excess rate per hour"
              value={content.extraHourRateMinor}
              error={errors.extraHourRateMinor}
              onChange={(extraHourRateMinor) => set({ extraHourRateMinor })}
            />
          )}
        </div>
      )}
    </>
  );
}
