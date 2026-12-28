import type {
  PackageAddon,
  ServicePricingMode,
  ServiceRateUnit,
} from "./catalog-service-terms.js";

const MINUTE_MS = 60_000;

export type PackageAddonChoice = { addonId: string; quantity: number };

export type DayPackage = {
  /** Guests covered by the package price. Not a maximum. */
  includedGuests: number;
  durationMinutes: number | null;
  addons: readonly PackageAddon[];
  venueId: string | null;
  includedServiceIds: readonly string[];
};

export type DayVenue = { id: string; includedMinutes: number | null };

export type DayService = {
  id: string;
  pricingMode: ServicePricingMode;
  rateUnit?: ServiceRateUnit | null;
  includedPax: number | null;
  maximumPax: number | null;
};

export type DayCatalog = {
  package: DayPackage | null;
  venue: DayVenue | null;
  services: readonly DayService[];
};

type DayServiceChoice = { serviceId: string; requestedPax?: number };

export type CustomerDayChoices = {
  startsAt?: string | null;
  endsAt?: string | null;
  guestCount?: number | null;
  packageId?: string | null;
  packageAddons?: PackageAddonChoice[];
  venueId?: string | null;
  venueMinutes?: number | null;
  services?: DayServiceChoice[];
};

const sameId = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

export const includesService = (
  pkg: Pick<DayPackage, "includedServiceIds"> | null,
  serviceId: string,
) => Boolean(pkg?.includedServiceIds.some((id) => sameId(id, serviceId)));

/** A venue is charged separately unless it is the package's own venue. */
export function isSeparateVenue(
  venueId: string | null | undefined,
  pkg: Pick<DayPackage, "venueId"> | null,
): venueId is string {
  return Boolean(venueId) && !(pkg?.venueId && sameId(pkg.venueId, venueId!));
}

export function additionalGuests(
  guestCount: number | null | undefined,
  includedGuests: number,
) {
  return Math.max(0, (guestCount ?? 0) - includedGuests);
}

/** Refuse unknown, repeated or per-guest add-ons. Guests come from the guest count. */
export function packageAddonsError(
  choices: readonly PackageAddonChoice[],
  addons: readonly PackageAddon[],
): string | null {
  if (new Set(choices.map(({ addonId }) => addonId)).size !== choices.length)
    return "Choose each package add-on only once.";

  for (const { addonId } of choices) {
    const addon = addons.find(({ id }) => id === addonId);

    if (!addon) return "A selected add-on is no longer in this package.";

    if (addon.unit === "guest")
      return "Set additional guests with the guest count.";
  }

  return null;
}

export function countUnavailablePackageAddons(
  choices: readonly PackageAddonChoice[],
  addons: readonly PackageAddon[],
) {
  return choices.filter(
    ({ addonId }) =>
      !addons.some(({ id, unit }) => id === addonId && unit !== "guest"),
  ).length;
}

export function additionalPackageHours(
  choices: readonly PackageAddonChoice[],
  addons: readonly PackageAddon[],
) {
  const hourIds = new Set(
    addons.filter(({ unit }) => unit === "hour").map(({ id }) => id),
  );

  return choices.reduce(
    (total, { addonId, quantity }) =>
      hourIds.has(addonId) ? total + quantity : total,
    0,
  );
}

/** Included plus additional package time. Null when the package has no duration. */
export function packageEventMinutes(
  pkg: Pick<DayPackage, "durationMinutes" | "addons">,
  choices: readonly PackageAddonChoice[],
) {
  return pkg.durationMinutes === null
    ? null
    : pkg.durationMinutes + additionalPackageHours(choices, pkg.addons) * 60;
}

export function venueExcessMinutes(
  venueMinutes: number | null | undefined,
  includedMinutes: number | null,
) {
  return includedMinutes === null || venueMinutes == null
    ? 0
    : Math.max(0, venueMinutes - includedMinutes);
}

/** Time at a separate venue: the customer's choice, else the event's or included time. */
export function separateVenueMinutes(
  venue: Pick<DayVenue, "includedMinutes">,
  chosenMinutes: number | null | undefined,
  packageMinutes: number | null,
) {
  if (venue.includedMinutes === null) return null;

  return chosenMinutes ?? packageMinutes ?? venue.includedMinutes;
}

export function deriveDayEndsAt(
  startsAt: string | null | undefined,
  minutes: number | null,
) {
  return startsAt && minutes
    ? new Date(Date.parse(startsAt) + minutes * MINUTE_MS).toISOString()
    : null;
}

export const chargesPerGuest = (
  service: Pick<DayService, "pricingMode" | "rateUnit" | "includedPax">,
) =>
  service.pricingMode === "rate"
    ? service.rateUnit === "pax"
    : service.pricingMode === "base_excess" && service.includedPax !== null;

/** A separate service starts at the day's guests or its own maximum. */
export function defaultServicePax(
  guestCount: number | null | undefined,
  maximumPax: number | null,
) {
  if (guestCount == null) return undefined;

  return maximumPax === null ? guestCount : Math.min(guestCount, maximumPax);
}

/**
 * Applies the booking form's rules to one customer day. The form, chat and
 * assistant share it, so the same choices always save the same day.
 */
export function normalizeCustomerDay<Day extends CustomerDayChoices>(
  day: Day,
  catalog: DayCatalog,
) {
  const pkg = catalog.package;
  const packageAddons = pkg ? (day.packageAddons ?? []) : [];

  const guestCount = pkg
    ? Math.max(pkg.includedGuests, day.guestCount ?? 0)
    : (day.guestCount ?? null);

  const packageMinutes = pkg ? packageEventMinutes(pkg, packageAddons) : null;
  const venueId = isSeparateVenue(day.venueId, pkg) ? day.venueId : null;
  const venue = venueId ? catalog.venue : null;

  const venueMinutes = venue
    ? separateVenueMinutes(venue, day.venueMinutes, packageMinutes)
    : null;

  const services = (day.services ?? []).map((choice) => {
    const service = catalog.services.find(({ id }) =>
      sameId(id, choice.serviceId),
    );

    if (
      !service ||
      choice.requestedPax !== undefined ||
      includesService(pkg, service.id) ||
      !chargesPerGuest(service)
    )
      return choice;

    const requestedPax = defaultServicePax(guestCount, service.maximumPax);

    return requestedPax === undefined ? choice : { ...choice, requestedPax };
  }) as NonNullable<Day["services"]>;

  return {
    ...day,
    guestCount,
    packageAddons,
    venueId,
    venueMinutes,
    services,
    endsAt: deriveDayEndsAt(day.startsAt, pkg ? packageMinutes : venueMinutes),
  };
}
