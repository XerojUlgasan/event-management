import {
  eventScopeSchema,
  type EventScope,
} from "@event-management/contracts/inquiry-confirmation";
import type {
  ManualQuotationItem,
  QuotationItemInput,
  Quotation,
  QuotationItem,
  QuotationPreparation,
  QuotationServicePricing,
} from "@event-management/contracts/quotations";
import { quotationItemDayIds } from "@event-management/contracts/quotations";
import {
  bookingHoursLabel,
  formatBudget,
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
  pesosToCentavos,
} from "../../utils/formatting/money";

export function quotationServicePricingLabel(pricing: QuotationServicePricing) {
  const {
    totalHours,
    includedHours,
    fixedPriceMinor,
    billableHours,
    hourlyRateMinor,
  } = pricing;

  if (
    includedHours === null &&
    hourlyRateMinor !== null &&
    billableHours === totalHours &&
    totalHours !== null
  )
    return `${bookingHoursLabel(totalHours)} × ${formatPesosFromMinor(hourlyRateMinor)}/hour`;

  const parts = [bookingHoursLabel(totalHours)];

  if (fixedPriceMinor !== null && includedHours !== null)
    parts.push(
      `${formatPesosFromMinor(fixedPriceMinor)} for ${bookingHoursLabel(includedHours)}`,
    );

  if (billableHours !== null && hourlyRateMinor !== null && billableHours > 0)
    parts.push(
      `${billableHours}${includedHours === null ? "" : " extra"} ${billableHours === 1 ? "hour" : "hours"} × ${formatPesosFromMinor(hourlyRateMinor)}/hour`,
    );

  return parts.join(" · ");
}

export function quotationItemAmount(
  item: Pick<QuotationItem, "amountMinor" | "direction">,
) {
  const amount = item.amountMinor ?? 0;

  return item.direction === "deduct" ? -amount : amount;
}

type AmountLine = Pick<QuotationItem, "amountMinor" | "direction" | "addon">;

export function quotationSubtotal(items: readonly AmountLine[], base = 0) {
  if (
    items.some(
      (item) => item.amountMinor === null || item.addon?.requiresRemoval,
    )
  )
    return null;

  const subtotal = items.reduce(
    (sum, item) => sum + quotationItemAmount(item),
    base,
  );

  return subtotal < 0
    ? formatSignedPesosFromMinor(subtotal)
    : formatPesosFromMinor(subtotal);
}

export type QuoteAdjustment = Omit<
  ManualQuotationItem,
  "eventDayId" | "eventDayIds"
> & {
  eventDayIds: string[];
};

export function adjustmentForEditing(
  item: QuotationItemInput,
): QuoteAdjustment {
  return {
    id: item.id,
    direction: item.direction,
    description: item.description,
    amountMinor: item.amountMinor,
    serviceId: null,
    kind: item.kind ?? (item.direction === "deduct" ? "deduction" : "addition"),
    eventDayIds:
      ("eventDayIds" in item ? item.eventDayIds : undefined) ??
      (item.eventDayId ? [item.eventDayId] : []),
  };
}

export function quotationDirectDayId(
  item: Pick<QuotationItem, "type" | "eventDayIds" | "eventDayId">,
) {
  const dayIds = quotationItemDayIds(item);

  // The package is a booking-wide charge, even for a one-day booking.
  return item.type !== "package" && dayIds.length === 1 ? dayIds[0] : null;
}

export function quotationItemsForDay<
  T extends Pick<QuotationItem, "type" | "eventDayIds" | "eventDayId">,
>(items: readonly T[], dayId: string) {
  return items.filter((item) => quotationDirectDayId(item) === dayId);
}

export function quotationBookingItems<
  T extends Pick<QuotationItem, "type" | "eventDayIds" | "eventDayId">,
>(items: readonly T[], scope?: EventScope | null) {
  const days = new Set(scope?.days.map(({ id }) => id));

  // Keep older items whose day is missing visible in the booking breakdown.
  return items.filter((item) => !days.has(quotationDirectDayId(item) ?? ""));
}

export function quoteBudget(budget: string | null | undefined, total: number) {
  if (!budget) return "Budget not set";

  const amount = budget.trim().replace(/^(?:PHP|₱)\s*/i, "");

  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount))
    return `Budget: ${formatBudget(budget)}`;

  const difference =
    pesosToCentavos(Number(amount.replaceAll(",", ""))) - total;

  if (!Number.isSafeInteger(difference))
    return `Budget: ${formatBudget(budget)}`;

  return difference === 0
    ? "Matches booking budget"
    : `${formatPesosFromMinor(Math.abs(difference))} ${difference < 0 ? "over" : "under"} budget`;
}

function comparableScope(scope: EventScope) {
  return eventScopeSchema.safeParse({
    ...scope,
    agreedPackageName: scope.agreedPackageName ?? null,
    budget: scope.budget ?? null,
  });
}

function comparableItems(items: QuotationItem[]) {
  return items.map((item) => [
    item.id,
    item.direction,
    ("type" in item ? item.type : undefined) ?? item.kind,
    item.description,
    item.amountMinor,
    ("catalogItemId" in item ? item.catalogItemId : undefined) ??
      item.serviceId,
    item.addon
      ? [
          item.addon.source.packageId,
          item.addon.source.addonId,
          item.addon.source.fixedPriceMinor,
          item.addon.source.includedHours,
          item.addon.source.hourlyRateMinor,
          item.addon.fixedPriceOverrideMinor,
          item.addon.hourlyRateOverrideMinor,
          item.addon.hours,
          item.addon.totalHours ?? null,
          item.addon.requiresRemoval ?? null,
        ]
      : (("eventDayIds" in item ? item.eventDayIds : undefined) ??
        item.eventDayId ??
        null),
    "pricing" in item ? item.pricing : null,
  ]);
}

export function matchesSentQuotation(
  offer: Quotation | null,
  preparation: QuotationPreparation,
  items: QuotationItem[],
  terms: string | null,
) {
  const scope = preparation.scope;

  if (
    !scope ||
    !offer?.scope ||
    preparation.currentOffer?.id !== offer.id ||
    preparation.currentOffer.updatedAt !== offer.updatedAt ||
    preparation.packageId !== offer.offeredPackageId ||
    preparation.baseAmountMinor !== offer.baseAmountMinor
  )
    return false;

  const prepared = comparableScope({ ...scope, terms });
  const delivered = comparableScope(offer.scope);

  return (
    prepared.success &&
    delivered.success &&
    JSON.stringify(prepared.data) === JSON.stringify(delivered.data) &&
    JSON.stringify(comparableItems(items)) ===
      JSON.stringify(comparableItems(offer.items))
  );
}
