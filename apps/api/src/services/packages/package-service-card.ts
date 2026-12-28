import type { loadPackageServices } from "../../data/packages/load-package-services.js";

export const packageServiceCard = (
  service: Awaited<ReturnType<typeof loadPackageServices>>[number],
) => ({
  serviceId: service.service_id,
  includedPax: service.included_pax,
  includedMinutes: service.included_minutes,
  allowExtraGuests: service.allow_extra_guests,
  extraPaxRateMinor:
    service.extra_pax_rate_minor === null
      ? null
      : Number(service.extra_pax_rate_minor),
  allowExtraHours: service.allow_extra_hours,
  extraHourRateMinor:
    service.extra_hour_rate_minor === null
      ? null
      : Number(service.extra_hour_rate_minor),
  sortOrder: service.sort_order,
  name: service.name,
  slug: service.slug,
  imageUrl: service.thumbnail_media_id
    ? `/v1/catalog-media/${service.thumbnail_media_id}`
    : null,
  standalone: {
    pricingMode: service.pricing_mode,
    rateUnit: service.rate_unit as "pax" | "hour" | null,
    basePriceMinor: Number(service.base_price_minor),
    includedPax: service.service_included_pax,
    includedMinutes: service.service_included_minutes,
    extraPaxRateMinor:
      service.service_extra_pax_rate_minor === null
        ? null
        : Number(service.service_extra_pax_rate_minor),
    extraHourRateMinor:
      service.service_extra_hour_rate_minor === null
        ? null
        : Number(service.service_extra_hour_rate_minor),
    maximumPax: service.maximum_pax,
    maximumMinutes: service.maximum_minutes,
    minimumPax: service.minimum_pax,
  },
});
