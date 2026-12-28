import {
  normalizeCustomerDay,
  packageAddonsError,
  type CustomerDayChoices,
} from "@event-management/contracts/booking-day-choices";
import {
  packageAddonsSchema,
  packageServiceRequestProblems,
  resolvePackageServiceTerms,
  type ServicePricingTerms,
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

  const packageServices = catalog.packageServices.filter(
    (row) => row.package_version_id === pkg?.version_id,
  );

  if (requested.packageId && !pkg) unavailable.push(requested.packageId);

  if (requested.venueId && !venue && requested.venueId !== pkg?.venue_id)
    unavailable.push(requested.venueId);

  for (const { serviceId } of requested.services ?? []) {
    const standalone = catalog.services.get(serviceId);

    const inclusion = packageServices.find((row) => row.service_id === serviceId);

    const terms = inclusion ?? standalone;

    if (!standalone || !terms) unavailable.push(serviceId);
    else
      services.push({
        id: serviceId,
        pricingMode: terms.pricing_mode,
        rateUnit: serviceRateUnitSchema.safeParse(terms.rate_unit).data,
        includedPax: terms.included_pax,
        maximumPax: terms.maximum_pax,
      });
  }

  const addons = packageAddonsSchema.safeParse(pkg?.addons).data ?? [];

  const serviceProblem = (requested.services ?? []).flatMap((choice) => {
    const row = packageServices.find(
      (item) => item.service_id === choice.serviceId,
    );

    if (!row) return [];

    const terms = resolvePackageServiceTerms(
      {
        pricingMode: row.pricing_mode as ServicePricingTerms["pricingMode"],
        rateUnit: row.rate_unit as ServicePricingTerms["rateUnit"],
        basePriceMinor: Number(row.base_price_minor),
        includedPax: row.service_included_pax,
        includedMinutes: row.service_included_minutes,
        extraPaxRateMinor:
          row.service_extra_pax_rate_minor === null
            ? null
            : Number(row.service_extra_pax_rate_minor),
        extraHourRateMinor:
          row.service_extra_hour_rate_minor === null
            ? null
            : Number(row.service_extra_hour_rate_minor),
        maximumPax: row.maximum_pax,
        maximumMinutes: row.maximum_minutes,
      },
      {
        serviceId: row.service_id,
        includedPax: row.included_pax,
        includedMinutes: row.included_minutes,
        allowExtraGuests: row.allow_extra_guests,
        extraPaxRateMinor:
          row.extra_pax_rate_minor === null
            ? null
            : Number(row.extra_pax_rate_minor),
        allowExtraHours: row.allow_extra_hours,
        extraHourRateMinor:
          row.extra_hour_rate_minor === null
            ? null
            : Number(row.extra_hour_rate_minor),
        sortOrder: row.sort_order,
      },
    );

    return packageServiceRequestProblems(
      terms,
      { maximumPax: row.maximum_pax, maximumMinutes: row.maximum_minutes },
      choice,
    ).map((problem) => `${row.name}: ${problem}`);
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
