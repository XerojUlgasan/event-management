import {
  normalizeCustomerDay,
  packageAddonsError,
  type CustomerDayChoices,
} from "@event-management/contracts/booking-day-choices";
import {
  packageAddonsSchema,
  packageServiceRequestProblems,
  serviceRateUnitSchema,
} from "@event-management/contracts/catalog-service-terms";
import { packageServiceTerms } from "../packages/package-service-card.js";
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

  const packageServices = catalog.packageServices.filter(
    (row) => row.package_version_id === pkg?.version_id,
  );

  if (requested.packageId && !pkg) unavailable.push(requested.packageId);

  if (requested.venueId && !venue && requested.venueId !== pkg?.venue_id)
    unavailable.push(requested.venueId);

  for (const { serviceId } of requested.services ?? []) {
    const standalone = catalog.services.get(serviceId);

    const inclusion = packageServices.find((row) => row.service_id === serviceId);

    if (!standalone) unavailable.push(serviceId);
    else if (inclusion)
      services.push({ id: serviceId, ...packageServiceTerms(inclusion) });
    else
      services.push({
        id: serviceId,
        pricingMode: standalone.pricing_mode,
        rateUnit: serviceRateUnitSchema.safeParse(standalone.rate_unit).data,
        includedPax: standalone.included_pax,
      });
  }

  const addons = packageAddonsSchema.safeParse(pkg?.addons).data ?? [];

  const serviceProblem = (requested.services ?? []).flatMap((choice) => {
    const row = packageServices.find(
      (item) => item.service_id === choice.serviceId,
    );

    if (!row) return [];

    const terms = packageServiceTerms(row);

    return packageServiceRequestProblems(terms, choice).map((problem) => `${row.name}: ${problem}`);
  })[0];

  const addonError =
    requested.packageId && !pkg
      ? null
      : (packageAddonsError(requested.packageAddons ?? [], addons) ??
        serviceProblem ??
        null);

  const day = normalizeCustomerDay(requested, {
    package: pkg
      ? {
          includedGuests: pkg.max_guests,
          durationMinutes: pkg.duration_minutes,
          addons,
          venueId: pkg.venue_id,
          includedServiceIds: packageServices.map((row) => row.service_id),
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
