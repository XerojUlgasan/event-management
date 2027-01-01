import {
  normalizeCustomerDay,
  venueFits,
  packageAddonsError,
  packageEventMinutes,
  packageServiceTimeError,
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

type VenueArrangement = {
  venueKind?:
    "none" | "included" | "separate" | "customer_provided" | "help_requested";
  customerVenue?: {
    name: string;
    address: string;
    instructions?: string | null;
  };
};

export function resolveCustomerDay<
  Day extends Omit<CustomerDayChoices, "venueKind"> & VenueArrangement,
>(requested: Day, catalog: Awaited<ReturnType<typeof readBookingDayCatalog>>) {
  const pkg = requested.packageId
    ? catalog.packages.get(requested.packageId)
    : undefined;

  const options = catalog.packageVenues.filter(
    (row) => row.package_version_id === pkg?.version_id,
  );

  const fitting = options.filter((option) =>
    venueFits(
      catalog.venues.get(option.venue_id)?.max_guests,
      requested.guestCount,
      pkg?.max_guests,
    ),
  );

  const venueId =
    requested.venueId === undefined && requested.venueKind === undefined
      ? fitting.length === 1
        ? fitting[0]!.venue_id
        : null
      : (requested.venueId ?? null);

  const included =
    !!venueId && options.some((option) => option.venue_id === venueId);

  const venueKind = venueId
    ? included
      ? "included"
      : "separate"
    : requested.venueKind === "customer_provided" ||
        requested.venueKind === "help_requested"
      ? requested.venueKind
      : "none";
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

  const eventMinutes = pkg
    ? packageEventMinutes(
        { durationMinutes: pkg.duration_minutes, addons },
        requested.packageAddons ?? [],
      )
    : null;

  const serviceProblem = (requested.services ?? []).flatMap((choice) => {
    const row = packageServices.find(
      (item) => item.service_id === choice.serviceId,
    );

    if (!row) return [];

    const terms = packageServiceTerms(row);

    const problem =
      packageServiceTimeError(eventMinutes, choice.requestedHours) ??
      packageServiceRequestProblems(terms, choice)[0];

    return problem ? [`${row.name}: ${problem}`] : [];
  })[0];

  const venueError =
    (requested.venueKind === "none" && venueId) ||
    (requested.venueKind !== undefined &&
      (requested.venueKind === "included" ||
        requested.venueKind === "separate") &&
      !venueId) ||
    (requested.venueKind === "included" && !included) ||
    (requested.venueKind === "separate" && included) ||
    (requested.venueId == null &&
      requested.venueKind === undefined &&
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

    const inclusion = packageServices.find(
      (row) =>
        row.package_version_id === pkg?.version_id &&
        row.service_id === choice.serviceId,
    );

    const definitions =
      packageAddonsSchema.safeParse(
        inclusion
          ? inclusion.service_addons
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

  const normalized = normalizeCustomerDay(
    {
      ...requested,
      venueKind: venueId
        ? included
          ? ("included" as const)
          : ("separate" as const)
        : ("none" as const),
    },
    {
      package: pkg
        ? {
            includedGuests: pkg.max_guests,
            durationMinutes: pkg.duration_minutes,
            addons,
            venueIds: options.map((o) => o.venue_id),
            includedServiceIds: packageServices
              .filter((row) => Number(row.add_price_minor) === 0)
              .map((row) => row.service_id),
          }
        : null,
      venue: venue
        ? { id: venue.id, includedMinutes: venue.included_minutes }
        : null,
      services,
    },
  );

  const day = {
    ...normalized,
    venueId,
    venueKind,
    customerVenue:
      venueKind === "customer_provided" ? requested.customerVenue : undefined,
    venueMinutes: included || !venueId ? null : normalized.venueMinutes,
  };

  return {
    day,
    pkg,
    addons,
    venueVersionId:
      options.find((o) => o.venue_id === venueId)?.venue_version_id ??
      venue?.version_id,
    venue: day.venueId ? venue : undefined,
    unavailable,
    addonError,
  };
}
