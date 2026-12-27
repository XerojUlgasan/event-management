import type { ServiceContent } from "@event-management/contracts/catalog";
import { centavosToPesos } from "../formatting/money";

/** Structured pricing/limit fields shown by the service editor and public page. */
export type ServiceTermsDraft = {
  pricingMode: "fixed" | "base_excess" | "rate";
  rateUnit: "pax" | "hour" | null;
  minimumPax: number | null;
  basePriceMinor: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: number | null;
  extraHourRateMinor: number | null;
  maximumPax: number | null;
  maximumMinutes: number | null;
};

/** Fills unset structured terms so editors and views read one complete shape. */
export function serviceTerms(item: {
  pricingMode?: ServiceContent["pricingMode"];
  rateUnit?: ServiceContent["rateUnit"];
  minimumPax?: number | null;
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
  maximumPax?: number | null;
  maximumMinutes?: number | null;
}): ServiceTermsDraft {
  return {
    pricingMode: item.pricingMode ?? "base_excess",
    rateUnit: item.rateUnit ?? null,
    minimumPax: item.minimumPax ?? null,
    basePriceMinor: item.basePriceMinor ?? null,
    includedPax: item.includedPax ?? null,
    includedMinutes: item.includedMinutes ?? null,
    extraPaxRateMinor: item.extraPaxRateMinor ?? null,
    extraHourRateMinor: item.extraHourRateMinor ?? null,
    maximumPax: item.maximumPax ?? null,
    maximumMinutes: item.maximumMinutes ?? null,
  };
}

/** Drop rates that belong to the unused unit of a single-unit service. */
export function serviceContentForSave(content: ServiceContent): ServiceContent {
  if (content.pricingMode !== "base_excess") return content;

  if (content.includedPax != null && content.includedMinutes == null)
    return { ...content, extraHourRateMinor: null };

  if (content.includedMinutes != null && content.includedPax == null)
    return { ...content, extraPaxRateMinor: null };

  return content;
}

const pesos = (amountMinor: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(centavosToPesos(amountMinor));

const whole = (value: number, unit: string) =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

/** Human-readable pricing summary for cards and public detail headers. */
export function serviceTermsPriceLabel(
  item: Parameters<typeof serviceTerms>[0],
) {
  const terms = serviceTerms(item);

  if (terms.basePriceMinor == null) return "Price on request";

  if (terms.pricingMode === "fixed")
    return `${pesos(terms.basePriceMinor)} per booking`;

  if (terms.pricingMode === "rate")
    return `${pesos(terms.basePriceMinor)} per ${terms.rateUnit === "hour" ? "hour" : "pax"}`;

  return pesos(terms.basePriceMinor);
}

/** Included/excess terms line, e.g. "Includes 50 pax or 4 hours · ₱… / extra guest". */
export function serviceTermsExcessLabel(
  item: Parameters<typeof serviceTerms>[0],
): string | null {
  const terms = serviceTerms(item);
  const parts: string[] = [];

  if (terms.pricingMode !== "base_excess") return null;

  const included: string[] = [];

  if (terms.includedPax != null)
    included.push(whole(terms.includedPax, "guest"));

  if (terms.includedMinutes != null)
    included.push(`${Math.round(terms.includedMinutes / 60)} hours`);

  if (included.length) parts.push(`Includes ${included.join(" and ")}`);

  if (terms.extraPaxRateMinor != null)
    parts.push(`${pesos(terms.extraPaxRateMinor)} / extra guest`);

  if (terms.extraHourRateMinor != null)
    parts.push(`${pesos(terms.extraHourRateMinor)} / extra hour`);

  return parts.length ? parts.join(" · ") : null;
}

/** Dual-limit copy shown on public pages when pax/minute maximums are set. */
export function serviceLimitCopy(
  item: Parameters<typeof serviceTerms>[0],
): string | null {
  const terms = serviceTerms(item);
  const { maximumPax, maximumMinutes } = terms;

  if (maximumPax != null && maximumMinutes != null)
    return `This service ends when whichever maximum is reached first — up to ${whole(maximumPax, "guest")} or ${Math.round(maximumMinutes / 60)} hours.`;

  if (maximumPax != null)
    return `This service is available for up to ${whole(maximumPax, "guest")}.`;

  if (maximumMinutes != null)
    return `This service is available for up to ${Math.round(maximumMinutes / 60)} hours.`;

  return null;
}

const positiveInt = (value: number | null | undefined) =>
  value == null ||
  (Number.isInteger(value) && value > 0 && value <= 2147483647);

const nonNegativeInt = (value: number | null | undefined) =>
  value == null ||
  (Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER);

/** Per-field problems keyed by form field name, for inline editor errors. */
export function serviceTermsFieldErrors(item: {
  pricingChoice?: "fixed" | "pax" | "hour" | "both";
  pricingMode?: ServiceContent["pricingMode"];
  rateUnit?: ServiceContent["rateUnit"];
  minimumPax?: number | null;
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
  maximumPax?: number | null;
  maximumMinutes?: number | null;
  availableQuantity?: number | null;
  availableUnit?: string | null;
}): Record<string, string> {
  const terms = serviceTerms(item);
  const errors: Record<string, string> = {};

  if (terms.basePriceMinor == null)
    errors.basePriceMinor = "Enter a base price.";
  else if (!nonNegativeInt(terms.basePriceMinor))
    errors.basePriceMinor = "Base price must be a whole number of centavos.";

  if (!positiveInt(terms.includedPax))
    if (terms.includedPax != null)
      errors.includedPax = "Must be a positive whole number.";

  if (!positiveInt(terms.maximumPax) && terms.maximumPax != null)
    errors.maximumPax = "Must be a positive whole number.";

  if (!positiveInt(terms.includedMinutes) && terms.includedMinutes != null)
    errors.includedMinutes = "Must be a positive whole number of minutes.";

  if (!positiveInt(terms.maximumMinutes) && terms.maximumMinutes != null)
    errors.maximumMinutes = "Must be a positive whole number of minutes.";

  if (terms.pricingMode === "rate" && !terms.rateUnit)
    errors.rateUnit = "Choose a rate unit.";

  if (
    terms.maximumPax != null &&
    terms.minimumPax != null &&
    terms.maximumPax < terms.minimumPax
  )
    errors.maximumPax = "Must be at least the minimum pax.";

  if (terms.pricingMode === "base_excess") {
    if (item.pricingChoice === "both") {
      if (terms.includedPax == null)
        errors.includedPax = "Enter included guests.";

      if (terms.includedMinutes == null)
        errors.includedMinutes = "Enter included time.";

      if (terms.extraPaxRateMinor == null)
        errors.extraPaxRateMinor = "Enter the extra guest rate.";

      if (terms.extraHourRateMinor == null)
        errors.extraHourRateMinor = "Enter the extra hour rate.";
    }

    if (
      terms.maximumPax != null &&
      terms.includedPax != null &&
      terms.maximumPax < terms.includedPax
    )
      errors.maximumPax = "Must be at least the included pax.";

    if (
      terms.maximumMinutes != null &&
      terms.includedMinutes != null &&
      terms.maximumMinutes < terms.includedMinutes
    )
      errors.maximumMinutes = "Must be at least the included time.";

    if (terms.includedPax == null && terms.includedMinutes == null) {
      if (terms.extraPaxRateMinor != null)
        errors.includedPax = "Enter included guests for this rate.";

      if (terms.extraHourRateMinor != null)
        errors.includedMinutes = "Enter included time for this rate.";
    }

    const excessPaxPossible =
      terms.includedPax != null &&
      (terms.maximumPax == null || terms.maximumPax > terms.includedPax);

    if (excessPaxPossible && terms.extraPaxRateMinor == null)
      errors.extraPaxRateMinor =
        "Guests can exceed the included amount — enter a rate.";

    const excessMinutesPossible =
      terms.includedMinutes != null &&
      (terms.maximumMinutes == null ||
        terms.maximumMinutes > terms.includedMinutes);

    if (excessMinutesPossible && terms.extraHourRateMinor == null)
      errors.extraHourRateMinor =
        "Minutes can exceed the included amount — enter a rate.";
  }

  if (item.availableQuantity != null && item.availableUnit == null)
    errors.availableUnit = "Required when a quantity is set.";

  return errors;
}

/**
 * Client-side mirror of `servicePricingTermsInputSchema` superRefine rules plus the
 * write-schema availability rule. Returns the first problem found.
 */
export function validateServiceTerms(item: {
  pricingChoice?: "fixed" | "pax" | "hour" | "both";
  pricingMode?: ServiceContent["pricingMode"];
  rateUnit?: ServiceContent["rateUnit"];
  minimumPax?: number | null;
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
  maximumPax?: number | null;
  maximumMinutes?: number | null;
  availableQuantity?: number | null;
  availableUnit?: string | null;
}): string | undefined {
  return Object.values(serviceTermsFieldErrors(item))[0];
}
