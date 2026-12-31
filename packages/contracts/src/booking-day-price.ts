import {
  additionalGuests,
  defaultServicePax,
  includesService,
  isSeparateVenue,
  packageEventMinutes,
  packageServiceTimeError,
  type PackageAddonChoice,
} from "./booking-day-choices.js";
import {
  calculateBaseExcessTotalMinor,
  calculateServiceTotalMinor,
  type PackageAddon,
  type ServicePricingMode,
  type ServiceRateUnit,
  type ResolvedPackageServiceTerms,
} from "./catalog-service-terms.js";

export type PricedPackage = {
  id: string;
  name: string;
  priceMinor: number | null;
  includedGuests: number;
  durationMinutes: number | null;
  addons: readonly PackageAddon[];
  venueId?: string | null;
  venueIds?: readonly string[];
  includedServiceIds: readonly string[];
};

export type PricedVenue = {
  id: string;
  name: string;
  priceMinor: number | null;
  overtimeRateMinor: number | null;
  excessMinutes: number;
};

export type PricedService = {
  addons?: readonly PackageAddon[];
  addonQuantities?: readonly PackageAddonChoice[];
  id: string;
  name: string;
  pricingMode: ServicePricingMode;
  basePriceMinor: number | null;
  rateUnit?: ServiceRateUnit | null;
  includedPax: number | null;
  includedMinutes: number | null;
  extraPaxRateMinor: number | null;
  extraHourRateMinor: number | null;
  /** Totals for the day. Extras are the part above the service's own base. */
  requestedPax?: number | null;
  requestedHours?: number | null;
  packageTerms?: Omit<
    ResolvedPackageServiceTerms,
    "pricingMode" | "rateUnit" | "basePriceMinor" | "addPriceMinor"
  > & { addPriceMinor?: number };
};

export type BookingDayPriceInput = {
  guestCount: number | null;
  package: PricedPackage | null;
  packageAddons: readonly PackageAddonChoice[];
  venue: PricedVenue | null;
  services: readonly PricedService[];
};

export type BookingDayPriceLine = {
  /** Stable and unique within the day. */
  key: string;
  source: "package" | "venue" | "service";
  sourceId: string;
  part: "base" | "guests" | "hours" | "item" | "overtime";
  addonId: string | null;
  name: string;
  quantity: number;
  unitRateMinor: number | null;
  /** Null means "Price on request" and is left out of the total. */
  amountMinor: number | null;
  /** Covered by the package price, so it adds no charge. */
  included: boolean;
};

export type BookingDayPriceProblem = {
  source: "package" | "venue" | "service";
  sourceId: string;
  message: string;
  code?: "package_service_time";
};

export type BookingDayPrice = {
  lines: BookingDayPriceLine[];
  totalMinor: number;
  /** False when a charge has no price yet. */
  complete: boolean;
  problems: BookingDayPriceProblem[];
};

const toMinor = (value: bigint) =>
  value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;

/** The one price calculation behind the catalog, booking form and quote. */
export function priceBookingDay(
  input: BookingDayPriceInput,
  options: { linesOnly: true },
): Omit<BookingDayPrice, "totalMinor">;

export function priceBookingDay(input: BookingDayPriceInput): BookingDayPrice;

export function priceBookingDay(
  input: BookingDayPriceInput,
  options?: { linesOnly: true },
) {
  const lines: BookingDayPriceLine[] = [];
  const problems: BookingDayPriceProblem[] = [];
  const pkg = input.package;
  const eventMinutes = pkg
    ? packageEventMinutes(pkg, input.packageAddons)
    : null;

  const add = (
    line: Omit<BookingDayPriceLine, "key" | "amountMinor" | "included"> &
      Partial<Pick<BookingDayPriceLine, "amountMinor" | "included">>,
  ) => {
    const { source, sourceId, part, addonId, quantity, unitRateMinor } = line;
    let { amountMinor } = line;

    if (amountMinor === undefined) {
      amountMinor =
        unitRateMinor === null
          ? null
          : toMinor(BigInt(quantity) * BigInt(unitRateMinor));

      if (amountMinor === null && unitRateMinor !== null)
        problems.push({
          source,
          sourceId,
          message: `${line.name} is priced outside the supported range.`,
        });
    }

    lines.push({
      included: false,
      ...line,
      amountMinor,
      key: [source, sourceId, addonId ? `addon:${addonId}` : part].join(":"),
    });
  };

  if (pkg) {
    const item = { source: "package", sourceId: pkg.id } as const;
    add({
      ...item,
      part: "base",
      addonId: null,
      name: pkg.name,
      quantity: 1,
      unitRateMinor: pkg.priceMinor,
    });

    const guests = additionalGuests(input.guestCount, pkg.includedGuests);

    if (guests)
      add({
        ...item,
        part: "guests",
        addonId: null,
        name: "Additional guests",
        quantity: guests,
        unitRateMinor:
          pkg.addons.find(({ unit }) => unit === "guest")?.priceMinor ?? null,
      });

    // Follow the package's own order, not the order the customer clicked.
    for (const addon of pkg.addons) {
      const choice = input.packageAddons.find(
        ({ addonId }) => addonId === addon.id,
      );

      if (!choice?.quantity || addon.unit === "guest") continue;

      add({
        ...item,
        part: addon.unit === "hour" ? "hours" : "item",
        addonId: addon.id,
        name: addon.unit === "hour" ? "Additional hours" : addon.label,
        quantity: choice.quantity,
        unitRateMinor: addon.priceMinor,
      });
    }
  }

  const { venue } = input;

  if (venue && isSeparateVenue(venue.id, pkg)) {
    const item = {
      source: "venue",
      sourceId: venue.id,
      addonId: null,
    } as const;
    add({
      ...item,
      part: "base",
      name: venue.name,
      quantity: 1,
      unitRateMinor: venue.priceMinor,
    });

    const overtimeHours = Math.ceil(venue.excessMinutes / 60);

    if (overtimeHours > 0)
      add({
        ...item,
        part: "overtime",
        name: "Venue overtime",
        quantity: overtimeHours,
        unitRateMinor: venue.overtimeRateMinor,
      });
  }

  for (const service of input.services) {
    const included = includesService(pkg, service.id);
    // An included service without its own numbers stays at its base.
    const pax =
      service.requestedPax ??
      (included || service.packageTerms
        ? null
        : (defaultServicePax(input.guestCount) ?? null));
    const minutes =
      service.requestedHours == null
        ? null
        : Math.round(service.requestedHours * 60);
    const item = {
      source: "service",
      sourceId: service.id,
      addonId: null,
    } as const;
    const base = { ...item, part: "base", name: service.name } as const;

    const timeError =
      included || service.packageTerms?.addPriceMinor
        ? packageServiceTimeError(eventMinutes, service.requestedHours)
        : null;

    if (timeError)
      problems.push({
        source: "service",
        sourceId: service.id,
        message: `${service.name}: ${timeError}`,
        code: "package_service_time",
      });

    if (
      pkg &&
      service.packageTerms &&
      (included || service.packageTerms.addPriceMinor)
    ) {
      const terms = service.packageTerms;
      const fee = terms.addPriceMinor ?? 0;
      add({ ...base, quantity: 1, unitRateMinor: fee, included: fee === 0 });
      const guests =
        terms.includedPax === null || pax === null
          ? 0
          : Math.max(0, pax - terms.includedPax);
      const hours =
        terms.includedMinutes === null || minutes === null
          ? 0
          : Math.ceil(Math.max(0, minutes - terms.includedMinutes) / 60);

      if (guests && terms.allowExtraGuests)
        add({
          ...item,
          part: "guests",
          name: `${service.name}: additional guests`,
          quantity: guests,
          unitRateMinor: terms.extraPaxRateMinor,
        });

      if (hours && terms.allowExtraHours)
        add({
          ...item,
          part: "hours",
          name: `${service.name}: additional hours`,
          quantity: hours,
          unitRateMinor: terms.extraHourRateMinor,
        });

      continue;
    }

    if (service.pricingMode === "rate") {
      if (included) {
        add({ ...base, quantity: 1, unitRateMinor: 0, included });
        continue;
      }

      const result = calculateServiceTotalMinor({
        pricingMode: "rate",
        rateUnit: service.rateUnit,
        basePriceMinor: BigInt(service.basePriceMinor ?? 0),
        pax,
        minutes,
        includedPax: null,
        includedMinutes: null,
        extraPaxRateMinor: null,
        extraHourRateMinor: null,
      });

      add({
        ...base,
        quantity:
          (result.ok ? result.billedPax : null) ??
          (service.rateUnit === "hour" ? (minutes ?? 0) / 60 : (pax ?? 0)),
        unitRateMinor: service.basePriceMinor,
        amountMinor:
          result.ok && service.basePriceMinor !== null
            ? toMinor(result.totalMinor)
            : null,
      });
      continue;
    }

    add({
      ...base,
      quantity: 1,
      unitRateMinor: included ? 0 : service.basePriceMinor,
      included,
    });

    if (service.pricingMode !== "base_excess") continue;

    // Only the extra counts are needed here. Missing rates are
    // reported per line, so one unpriced extra doesn't hide the others.
    const extras = calculateBaseExcessTotalMinor({
      basePriceMinor: 0n,
      pax,
      minutes,
      includedPax: service.includedPax,
      includedMinutes: service.includedMinutes,
      extraPaxRateMinor: 0n,
      extraHourRateMinor: 0n,
    });

    if (!extras.ok) continue;

    if (extras.extraPax)
      add({
        ...item,
        part: "guests",
        name: `${service.name}: additional guests`,
        quantity: extras.extraPax,
        unitRateMinor: service.extraPaxRateMinor,
      });

    if (extras.extraHours)
      add({
        ...item,
        part: "hours",
        name: `${service.name}: additional hours`,
        quantity: extras.extraHours,
        unitRateMinor: service.extraHourRateMinor,
      });
  }

  // Service items apply to every pricing mode, including zero-base inclusions.
  for (const service of input.services) {
    for (const addon of service.addons ?? []) {
      if (addon.unit !== "item") continue;

      const choice = service.addonQuantities?.find(
        ({ addonId }) => addonId === addon.id,
      );

      if (!choice?.quantity) continue;

      add({
        source: "service",
        sourceId: service.id,
        addonId: addon.id,
        part: "item",
        name: service.name + ": " + addon.label,
        quantity: choice.quantity,
        unitRateMinor: addon.priceMinor,
      });
    }
  }

  const result = {
    lines,
    complete: lines.every(({ amountMinor }) => amountMinor !== null),
    problems,
  };

  if (options?.linesOnly) return result;

  const total = toMinor(
    lines.reduce((sum, { amountMinor }) => sum + BigInt(amountMinor ?? 0), 0n),
  );

  if (total === null) throw new RangeError("Booking day total is too large");

  return { ...result, totalMinor: total };
}
