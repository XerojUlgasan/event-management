import {
  normalizeCustomerDay,
  chargesPerGuest,
  packageAddonsError,
  type CustomerDayChoices,
  type DayService,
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
  const options = catalog.packageVenues.filter(
    (row) => row.package_version_id === pkg?.version_id,
  );
  const input = requested as Day & {
    venueKind?: "none" | "included" | "separate";
  };
  const fitting = options.filter((option) => {
    const candidate = catalog.venues.get(option.venue_id);
    return (
      candidate &&
      candidate.max_guests != null &&
      candidate.max_guests >=
        Math.max(requested.guestCount ?? 0, pkg?.max_guests ?? 0)
    );
  });
  const venueId =
    requested.venueId === undefined && input.venueKind === undefined
      ? fitting.length === 1
        ? fitting[0]!.venue_id
        : null
      : (requested.venueId ?? null);
  const included =
    !!venueId && options.some((option) => option.venue_id === venueId);
  const venueKind = venueId ? (included ? "included" : "separate") : "none";
  const venue = venueId ? catalog.venues.get(venueId) : undefined;
  const unavailable = [];
  const services: DayService[] = [];

  const packageServices = catalog.packageServices.filter(
    (row) => row.package_version_id === pkg?.version_id,
  );

  if (requested.packageId && !pkg) unavailable.push(requested.packageId);

  if (venueId && !venue) unavailable.push(venueId);

  for (const { serviceId } of requested.services ?? []) {
    const standalone = catalog.services.get(serviceId);

    const inclusion = packageServices.find(
      (row) => row.service_id === serviceId,
    );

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

    return packageServiceRequestProblems(terms, choice).map(
      (problem) => `${row.name}: ${problem}`,
    );
  })[0];

  const venueError =
    (input.venueKind === "none" && venueId) ||
    (input.venueKind !== undefined && input.venueKind !== "none" && !venueId) ||
    (input.venueKind === "included" && !included) ||
    (requested.venueId === undefined &&
      input.venueKind === undefined &&
      fitting.length > 1)
      ? "Choose a valid venue option."
      : venue &&
          (venue.max_guests == null ||
            venue.max_guests <
              Math.max(requested.guestCount ?? 0, pkg?.max_guests ?? 0))
        ? "The selected venue cannot accommodate this guest count."
        : null;
  const serviceAddonError = (requested.services ?? []).flatMap((choice) => {
    const selections =
      (
        choice as typeof choice & {
          addonQuantities?: { addonId: string; quantity: number }[];
        }
      ).addonQuantities ?? [];
    const inclusion = catalog.includedAddons.find(
      (row) =>
        row.package_version_id === pkg?.version_id &&
        row.service_id === choice.serviceId,
    );
    const definitions =
      packageAddonsSchema.safeParse(
        inclusion
          ? inclusion.addons
          : catalog.services.get(choice.serviceId)?.addons,
      ).data ?? [];
    if (
      new Set(selections.map((item) => item.addonId)).size !==
        selections.length ||
      selections.some(
        (item) =>
          !definitions.some(
            (addon) => addon.id === item.addonId && addon.unit === "item",
          ),
      )
    )
      return ["Choose valid service add-ons only once."];
    return [];
  })[0];

  const addonError =
    requested.packageId && !pkg
      ? null
      : (venueError ??
        serviceAddonError ??
        packageAddonsError(requested.packageAddons ?? [], addons) ??
        serviceProblem ??
        null);

  const normalized = normalizeCustomerDay(requested, {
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

  const day = {
    ...normalized,
    guestCount: requested.guestCount ?? null,
    services: normalized.services.map((choice, index) => {
      const original = requested.services?.[index];
      const service = services.find((item) => item.id === choice.serviceId);
      const isIncluded = packageServices.some(
        (item) => item.service_id === choice.serviceId,
      );
      if (
        original?.requestedPax === undefined &&
        service &&
        !isIncluded &&
        chargesPerGuest(service)
      ) {
        const { requestedPax: _defaultPax, ...rest } = choice;
        return requested.guestCount == null
          ? rest
          : { ...rest, requestedPax: requested.guestCount };
      }
      return choice;
    }),
    venueId,
    venueKind,
    venueMinutes: included || !venueId ? null : normalized.venueMinutes,
  };

  return {
    day,
    pkg,
    addons,
    venue: day.venueId ? venue : undefined,
    unavailable,
    addonError,
  };
}
