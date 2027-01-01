import { sql } from "kysely";
import type { JsonValue } from "../../db/types.js";
import type { ServicePricingTerms } from "@event-management/contracts/catalog-service-terms";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { galleryIds } from "../../utils/catalog-gallery.js";

export function servicePricingTerms(v: ServiceContent): ServicePricingTerms {
  return {
    pricingMode: v.pricingMode,
    basePriceMinor: v.basePriceMinor,
    includedPax: v.includedPax ?? null,
    includedMinutes: v.includedMinutes ?? null,
    extraPaxRateMinor: v.extraPaxRateMinor ?? null,
    extraHourRateMinor: v.extraHourRateMinor ?? null,
    rateUnit: v.pricingMode === "rate" ? (v.rateUnit ?? null) : null,
  };
}

export const columns = (v: ServiceContent, slug: string) => {
  const terms = servicePricingTerms(v);

  return {
    name: v.name.trim(),
    slug,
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
    ...(v.contents !== undefined
      ? { contents: sql<JsonValue>`${JSON.stringify(v.contents)}::jsonb` }
      : {}),
    ...(v.addons !== undefined
      ? { addons: sql<JsonValue>`${JSON.stringify(v.addons)}::jsonb` }
      : {}),
    pricing_mode: terms.pricingMode,
    base_price_minor: terms.basePriceMinor,
    included_pax: terms.includedPax,
    included_minutes: terms.includedMinutes,
    extra_pax_rate_minor: terms.extraPaxRateMinor,
    extra_hour_rate_minor: terms.extraHourRateMinor,
    rate_unit: terms.rateUnit,
  };
};
