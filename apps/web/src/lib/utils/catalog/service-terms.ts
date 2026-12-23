import type {
  CatalogSection,
  CatalogWidget,
  ServiceContent,
} from "@event-management/contracts/catalog";
import { CATALOG_COLUMNS } from "@event-management/contracts/catalog";
import {
  centavosToPesos,
  pesosToCentavos,
  servicePricingLabels,
} from "../formatting/money";
import type { ServicePricing } from "@event-management/contracts/catalog";

/** Structured pricing/limit fields shown by the service editor and public page. */
export type ServiceTermsDraft = {
  pricingMode: "fixed" | "base_excess";
  basePriceMinor: number | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: number | null;
  extraHourRateMinor: number | null;
  maximumPax: number | null;
  maximumMinutes: number | null;
};

/**
 * Normalizes a service payload into structured terms. Legacy services only
 * carry whole-peso fields, so they map onto `base_excess` the same way the API
 * does in `effectiveServicePricing`.
 */
export function serviceTerms(item: {
  pricingMode?: ServiceContent["pricingMode"];
  basePriceMinor?: number | null;
  includedPax?: number | null;
  includedMinutes?: number | null;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
  maximumPax?: number | null;
  maximumMinutes?: number | null;
  fixedPricePesos?: number | null;
  hourlyRatePesos?: number | null;
  includedHours?: number | null;
}): ServiceTermsDraft {
  if (item.pricingMode != null || item.basePriceMinor != null)
    return {
      pricingMode: item.pricingMode === "fixed" ? "fixed" : "base_excess",
      basePriceMinor: item.basePriceMinor ?? null,
      includedPax: item.includedPax ?? null,
      includedMinutes: item.includedMinutes ?? null,
      extraPaxRateMinor: item.extraPaxRateMinor ?? null,
      extraHourRateMinor: item.extraHourRateMinor ?? null,
      maximumPax: item.maximumPax ?? null,
      maximumMinutes: item.maximumMinutes ?? null,
    };

  const hourlyMinor =
    item.hourlyRatePesos != null ? pesosToCentavos(item.hourlyRatePesos) : null;
  const fixedMinor =
    item.fixedPricePesos != null
      ? pesosToCentavos(item.fixedPricePesos)
      : null;

  return {
    pricingMode: "base_excess",
    basePriceMinor: fixedMinor ?? hourlyMinor,
    includedPax: null,
    includedMinutes:
      item.includedHours != null ? item.includedHours * 60 : null,
    extraPaxRateMinor: null,
    extraHourRateMinor: hourlyMinor,
    maximumPax: null,
    maximumMinutes: null,
  };
}

const pesos = (amountMinor: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(centavosToPesos(amountMinor));

const whole = (value: number, unit: string) =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

const legacyPricing = (item: {
  hourlyRatePesos?: number | null;
  fixedPricePesos?: number | null;
  includedHours?: number | null;
}): ServicePricing => ({
  hourlyRatePesos: item.hourlyRatePesos ?? null,
  fixedPricePesos: item.fixedPricePesos ?? null,
  includedHours: item.includedHours ?? null,
});

const isStructured = (item: { pricingMode?: unknown; basePriceMinor?: unknown }) =>
  item.pricingMode != null || item.basePriceMinor != null;

/** Human-readable pricing summary for cards and public detail headers. */
export function serviceTermsPriceLabel(item: Parameters<typeof serviceTerms>[0]) {
  if (!isStructured(item))
    return servicePricingLabels(legacyPricing(item)).price;

  const terms = serviceTerms(item);

  if (terms.basePriceMinor == null) return "Price on request";

  if (terms.pricingMode === "fixed") return `${pesos(terms.basePriceMinor)} per booking`;

  return pesos(terms.basePriceMinor);
}

/** Included/excess terms line, e.g. "Includes 50 pax or 4 hours · ₱… / extra guest". */
export function serviceTermsExcessLabel(
  item: Parameters<typeof serviceTerms>[0],
): string | null {
  if (!isStructured(item))
    return servicePricingLabels(legacyPricing(item)).excess ?? null;

  const terms = serviceTerms(item);
  const parts: string[] = [];

  if (terms.pricingMode !== "base_excess") return null;

  const included: string[] = [];

  if (terms.includedPax != null)
    included.push(whole(terms.includedPax, "guest"));

  if (terms.includedMinutes != null)
    included.push(`${Math.round(terms.includedMinutes / 60)} hours`);

  if (included.length)
    parts.push(`Includes ${included.join(" or ")}`);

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
  pricingMode?: ServiceContent["pricingMode"];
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
    errors.maximumMinutes = "Must be at least the included minutes.";

  if (terms.pricingMode === "base_excess") {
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
 * Client-side mirror of `servicePricingTermsSchema` superRefine rules plus the
 * write-schema availability rule. Returns the first problem found.
 */
export function validateServiceTerms(item: {
  pricingMode?: ServiceContent["pricingMode"];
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

/** Ensures a full-width photo widget exists so the cover image renders publicly. */
export function withCoverPhotoSection(
  sections: CatalogSection[],
  mediaId: string | null,
): CatalogSection[] {
  if (
    !mediaId ||
    sections.some((section) =>
      section.widgets.some(
        (widget) => widget.type === "photo" && widget.media?.id === mediaId,
      ),
    )
  )
    return sections;

  const widget: CatalogWidget = {
    id: crypto.randomUUID(),
    type: "photo",
    x: 0,
    y: 0,
    w: CATALOG_COLUMNS,
    h: 6,
    markdown: "",
    media: {
      id: mediaId,
      kind: "image",
      source: "upload",
      url: `/v1/catalog-media/${mediaId}`,
    },
    alt: "",
    caption: "",
    autoplay: false,
  };

  return [
    {
      id: crypto.randomUUID(),
      title: "",
      columns: CATALOG_COLUMNS,
      widgets: [widget],
    },
    ...sections,
  ];
}
