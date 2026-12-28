import {
  normalizeCustomerDay,
  packageAddonsError,
  type CustomerDayChoices,
} from "@event-management/contracts/booking-day-choices";
import {
  packageAddonsSchema,
  packageContentsSchema,
  serviceRateUnitSchema,
} from "@event-management/contracts/catalog-service-terms";
import type { readBookingDayCatalog } from "../../data/booking-requests/read-booking-draft-catalog.js";

export function resolveCustomerDay<Day extends CustomerDayChoices>(
  requested: Day,
  catalog: Awaited<ReturnType<typeof readBookingDayCatalog>>,
) {
  const pkg = requested.packageId
    ? catalog.packages.get(requested.packageId)
    : undefined;
  const venue = requested.venueId
    ? catalog.venues.get(requested.venueId)
    : undefined;
  const unavailable = [];
  const services = [];

  if (requested.packageId && !pkg) unavailable.push(requested.packageId);

  if (requested.venueId && !venue && requested.venueId !== pkg?.venue_id)
    unavailable.push(requested.venueId);

  for (const { serviceId } of requested.services ?? []) {
    const service = catalog.services.get(serviceId);

    if (!service) unavailable.push(serviceId);
    else
      services.push({
        id: service.id,
        pricingMode: service.pricing_mode,
        rateUnit: serviceRateUnitSchema.safeParse(service.rate_unit).data,
        includedPax: service.included_pax,
        maximumPax: service.maximum_pax,
      });
  }

  const addons = packageAddonsSchema.safeParse(pkg?.addons).data ?? [];
  const contents = packageContentsSchema.safeParse(pkg?.contents).data;
  const addonError =
    requested.packageId && !pkg
      ? null
      : packageAddonsError(requested.packageAddons ?? [], addons);

  const day = normalizeCustomerDay(requested, {
    package: pkg
      ? {
          includedGuests: pkg.max_guests,
          durationMinutes: pkg.duration_minutes,
          addons,
          venueId: pkg.venue_id,
          includedServiceIds:
            contents?.inclusions.flatMap((item) =>
              item.type === "service" ? [item.service_id] : [],
            ) ?? [],
        }
      : null,
    venue: venue
      ? { id: venue.id, includedMinutes: venue.included_minutes }
      : null,
    services,
  });

  return {
    day,
    pkg,
    addons,
    venue: day.venueId ? venue : undefined,
    unavailable,
    addonError,
  };
}
