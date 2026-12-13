import {
  eventScopeSchema,
  type EventScope,
} from "@event-management/contracts/inquiry-confirmation";
import type {
  ManualQuotationItem,
  Quotation,
  QuotationItem,
  QuotationPreparation,
} from "@event-management/contracts/quotations";
import {
  formatBudget,
  formatPesosFromMinor,
  pesosToCentavos,
} from "../../utils/formatting/money";

export function quotationItemAmount(item: QuotationItem) {
  const amount = item.amountMinor ?? 0;

  return item.direction === "deduct" ? -amount : amount;
}

export function quoteDayItems(items: ManualQuotationItem[], dayId: string) {
  return items.filter((item) => item.eventDayId === dayId);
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
    item.kind,
    item.description,
    item.amountMinor,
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
      : (item.eventDayId ?? null),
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
