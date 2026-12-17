import { createHash } from "node:crypto";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { pesosToCentavos } from "@event-management/contracts/money";
import {
  calculateQuotationAddonAmount,
  MAX_QUOTATION_HOURS,
  type CalculatedQuotationItem,
  type QuotationItem,
  type QuotationServicePricing,
} from "@event-management/contracts/quotations";
import type { Selectable, Transaction } from "kysely";
import { packageServiceIds } from "../../data/booking-requests/package-day-services.js";
import {
  quotationServicesData,
  quotationVenuesData,
} from "../../data/quotations/quotation-catalog.js";
import type {
  BookingRequests,
  DB,
  Packages,
  Quotations,
} from "../../db/types.js";
import { basePrice, quotationItems } from "./quotation-context.js";

function lineId(type: CalculatedQuotationItem["type"], ...ids: string[]) {
  const bytes = createHash("sha256")
    .update(JSON.stringify(["clemora-quotation-line", type, ...ids]))
    .digest()
    .subarray(0, 16);

  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type ServiceRates = Pick<
  QuotationServicePricing,
  "fixedPriceMinor" | "includedHours" | "hourlyRateMinor"
>;

function priorServiceRates(item: QuotationItem) {
  if (item.type === "service")
    return {
      id: item.catalogItemId,
      fixedPriceMinor: item.pricing.fixedPriceMinor,
      includedHours: item.pricing.includedHours,
      hourlyRateMinor: item.pricing.hourlyRateMinor,
    };

  if (!item.addon) return undefined;

  const { source, fixedPriceOverrideMinor, hourlyRateOverrideMinor } =
    item.addon;

  return {
    id: item.serviceId,
    fixedPriceMinor: fixedPriceOverrideMinor ?? source.fixedPriceMinor,
    includedHours: source.includedHours,
    hourlyRateMinor: hourlyRateOverrideMinor ?? source.hourlyRateMinor,
  };
}

function plannedHours(assignments: { hours: number | null }[]) {
  if (
    assignments.some(
      ({ hours }) => hours === null || !Number.isInteger(hours) || hours <= 0,
    )
  )
    return null;

  const sum = assignments.reduce((total, { hours }) => total + hours!, 0);

  return sum <= MAX_QUOTATION_HOURS ? sum : null;
}

export async function quotationPricing(
  trx: Transaction<DB>,
  booking: Pick<Selectable<BookingRequests>, "organizer_id">,
  pkg: Selectable<Packages> | undefined,
  scope: EventScope,
  offer: Selectable<Quotations> | undefined,
  selectedRepricing: string[],
  lock: boolean,
) {
  const prior = offer ? quotationItems(offer.items) : [];

  const priorLines = new Map(prior.map((item) => [item.id, item]));

  const priorRates = new Map(
    prior.flatMap((item) => {
      const rates = priorServiceRates(item);

      return rates ? [[rates.id, rates] as const] : [];
    }),
  );

  const items: CalculatedQuotationItem[] = [];
  const blockers: string[] = [];
  const repriceItems: string[] = [];
  const repricableItemIds: string[] = [];
  const repricing = new Set(selectedRepricing);

  function keepsRate(id: string, previous: boolean) {
    if (!previous) return false;

    repricableItemIds.push(id);

    if (!repricing.has(id)) return true;

    repriceItems.push(id);

    return false;
  }

  if (pkg) {
    const id = lineId("package", pkg.id);
    const previous = priorLines.get(id);
    const legacyBase =
      offer?.offered_package_id === pkg.id && offer.base_amount_minor > 0
        ? offer.base_amount_minor
        : null;
    const oldAmount =
      previous?.type === "package" ? previous.amountMinor : legacyBase;
    const amountMinor = keepsRate(id, oldAmount !== null)
      ? oldAmount
      : basePrice(pkg.price);

    if (amountMinor === null)
      blockers.push(`Set a supported price for ${pkg.name}.`);

    items.push({
      id,
      type: "package",
      catalogItemId: pkg.id,
      description: pkg.name,
      direction: "add",
      eventDayIds: scope.days.map((day) => day.id),
      amountMinor,
    });
  }

  const included = packageServiceIds(pkg?.canvas);
  const assignments = new Map<
    string,
    { dayId: string; name: string; hours: number | null }[]
  >();
  const venueIds = new Set<string>();

  for (const day of scope.days) {
    if (day.venueId) venueIds.add(day.venueId);

    for (const { serviceId, name, hours } of day.services) {
      // The package covers its inclusions at every planned hour count.
      if (!serviceId || included.has(serviceId)) continue;

      const days = assignments.get(serviceId) ?? [];
      days.push({ dayId: day.id, name, hours });
      assignments.set(serviceId, days);
    }
  }

  const venues = await quotationVenuesData(
    trx,
    booking.organizer_id,
    [...venueIds],
    lock,
  );

  const byVenue = new Map(venues.map((venue) => [venue.id, venue]));

  for (const day of scope.days) {
    if (!day.venueId) continue;

    const venue = byVenue.get(day.venueId);
    const id = lineId("venue", day.venueId, day.id);
    const previous = priorLines.get(id);
    const previousAmount =
      previous?.type === "venue" ? previous.amountMinor : null;
    const keepRate = keepsRate(id, previousAmount !== null);
    const description = day.venueName ?? venue?.name ?? "Venue";
    const active = venue && !venue.archived_at;
    const amountMinor = active
      ? keepRate
        ? previousAmount
        : venue.fixed_price_pesos === null
          ? null
          : basePrice(venue.fixed_price_pesos)
      : null;

    if (amountMinor === null)
      blockers.push(
        active
          ? `Set a supported catalog price for ${description} on ${day.date}.`
          : `Choose an available venue for ${day.date}.`,
      );

    items.push({
      id,
      type: "venue",
      catalogItemId: day.venueId,
      description,
      direction: "add",
      eventDayIds: [day.id],
      amountMinor,
    });
  }

  const services = await quotationServicesData(
    trx,
    booking.organizer_id,
    [...assignments.keys()],
    lock,
  );

  const byService = new Map(services.map((service) => [service.id, service]));

  for (const [serviceId, days] of assignments) {
    const id = lineId("service", serviceId);
    const service = byService.get(serviceId);
    const previous = priorRates.get(serviceId);
    const keepRate = keepsRate(id, previous !== undefined);
    const description = service?.name ?? days[0]!.name;
    const rates: ServiceRates =
      previous && keepRate
        ? {
            fixedPriceMinor: previous.fixedPriceMinor,
            includedHours: previous.includedHours,
            hourlyRateMinor: previous.hourlyRateMinor,
          }
        : {
            fixedPriceMinor: catalogRate(service?.fixed_price_pesos),
            includedHours: service?.included_hours ?? null,
            hourlyRateMinor: catalogRate(service?.hourly_rate_pesos),
          };
    const totalHours = plannedHours(days);
    const billableHours =
      totalHours === null
        ? null
        : Math.max(0, totalHours - (rates.includedHours ?? 0));
    const active = service && !service.archived_at;
    const amountMinor =
      !active || totalHours === null
        ? null
        : calculateQuotationAddonAmount({
            source: { packageId: null, addonId: id, ...rates },
            fixedPriceOverrideMinor: null,
            hourlyRateOverrideMinor: null,
            hours: billableHours,
          }).amountMinor;

    if (amountMinor === null)
      blockers.push(
        !active
          ? `Remove or replace unavailable service ${description} in Planning.`
          : totalHours === null
            ? `Enter whole hours for ${description} on each assigned day in Planning.`
            : `Set supported catalog pricing terms for ${description}.`,
      );

    items.push({
      id,
      type: "service",
      catalogItemId: serviceId,
      description,
      direction: "add",
      eventDayIds: days.map(({ dayId }) => dayId),
      amountMinor,
      pricing: { ...rates, totalHours, billableHours },
    });
  }

  const expectedPricingRevision = createHash("sha256")
    .update(JSON.stringify({ scope: scope.days, items, repriceItems }))
    .digest("hex");

  return {
    items,
    blockers,
    expectedPricingRevision,
    repriceItems,
    repricableItemIds,
  };
}

function catalogRate(pesos: number | null | undefined) {
  return pesos == null ? null : pesosToCentavos(pesos);
}
