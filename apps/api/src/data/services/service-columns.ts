import { pesosToCentavos } from "@event-management/contracts/money";
import type { ServicePricingTerms } from "@event-management/contracts/catalog-service-terms";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { galleryIds } from "../../utils/catalog-gallery.js";

/**
 * Derives the structured pricing terms from the legacy whole-peso fields.
 * Legacy services are hourly-based, so they map to `base_excess`: the fixed
 * price (or first hour) is the base charge, `included_hours` becomes
 * `included_minutes`, and the hourly rate becomes the excess hour rate.
 */
export function effectiveServicePricing(
  v: ServiceContent,
): ServicePricingTerms {
  return {
    pricingMode: v.pricingMode ?? "base_excess",
    basePriceMinor:
      v.basePriceMinor ??
      pesosToCentavos(v.fixedPricePesos ?? v.hourlyRatePesos ?? 0),
    includedPax: v.includedPax !== undefined ? v.includedPax : null,
    includedMinutes:
      v.includedMinutes !== undefined
        ? v.includedMinutes
        : v.includedHours !== null
          ? v.includedHours * 60
          : null,
    extraPaxRateMinor:
      v.extraPaxRateMinor !== undefined ? v.extraPaxRateMinor : null,
    extraHourRateMinor:
      v.extraHourRateMinor !== undefined
        ? v.extraHourRateMinor
        : v.hourlyRatePesos != null
          ? pesosToCentavos(v.hourlyRatePesos)
          : null,
    maximumPax: v.maximumPax !== undefined ? v.maximumPax : null,
    maximumMinutes: v.maximumMinutes !== undefined ? v.maximumMinutes : null,
    minimumPax: v.minimumPax ?? null,
    rateUnit: v.pricingMode === "rate" ? (v.rateUnit ?? null) : null,
  };
}

export const columns = (v: ServiceContent, slug: string) => {
  const terms = effectiveServicePricing(v);

  return {
    name: v.name.trim(),
    slug,
    hourly_rate_pesos: v.hourlyRatePesos ?? null,
    fixed_price_pesos: v.fixedPricePesos,
    included_hours: v.includedHours,
    description: v.description,
    ...(v.thumbnailMediaId !== undefined
      ? { thumbnail_media_id: v.thumbnailMediaId ?? null }
      : {}),
    ...(v.galleryMediaIds !== undefined
      ? { gallery_media_ids: galleryIds(v.galleryMediaIds) }
      : {}),
    ...(v.eventType !== undefined ? { event_type: v.eventType ?? null } : {}),
    ...(v.category !== undefined ? { category: v.category ?? null } : {}),
    ...(v.providerType !== undefined ? { provider_type: v.providerType } : {}),
    ...(v.availableQuantity !== undefined
      ? { available_quantity: v.availableQuantity ?? null }
      : {}),
    ...(v.availableUnit !== undefined
      ? { available_unit: v.availableUnit ?? null }
      : {}),
    ...(v.minimumLeadDays !== undefined
      ? { minimum_lead_days: v.minimumLeadDays }
      : {}),
    pricing_mode: terms.pricingMode,
    base_price_minor: terms.basePriceMinor,
    included_pax: terms.includedPax,
    included_minutes: terms.includedMinutes,
    extra_pax_rate_minor: terms.extraPaxRateMinor,
    extra_hour_rate_minor: terms.extraHourRateMinor,
    maximum_pax: terms.maximumPax,
    maximum_minutes: terms.maximumMinutes,
    ...(v.minimumPax !== undefined ? { minimum_pax: v.minimumPax } : {}),
    rate_unit: terms.rateUnit,
  };
};
