import type { QuotationItemInput } from "@event-management/contracts/quotations";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

export function isQuotationExtra(item: QuotationItemInput) {
  return item.part != null && item.part !== "base";
}

export function isEditableQuotationExtra(item: QuotationItemInput) {
  return (
    isQuotationExtra(item) && (item.type !== "service" || item.part !== "item")
  );
}

function listingKey(item: QuotationItemInput) {
  return [
    item.type,
    item.packageId ?? item.venueId ?? item.serviceId ?? item.id,
  ].join(":");
}

export function quotationLineKey(item: QuotationItemInput) {
  return [listingKey(item), item.part ?? "base", item.addonId ?? ""].join(":");
}

export function groupedQuotationLines<Item extends QuotationItemInput>(
  items: readonly Item[],
) {
  const groups = new Map<string, Item[]>();

  for (const item of items) {
    const key = listingKey(item);
    const group = groups.get(key);

    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  return [...groups.values()].flatMap((group) => {
    const base = group.find((item) => !isQuotationExtra(item));

    return (
      base ? [base, ...group.filter((item) => item !== base)] : group
    ).map((item) => ({ item, indented: !!base && item !== base }));
  });
}

export function quotationLineRate(item: QuotationItemInput) {
  const quantity = item.quantity ?? 1;
  const extra = isQuotationExtra(item);

  if (!extra && (quantity === 1 || item.unitPriceMinor == null)) return null;

  const hours =
    item.part === "hours" ||
    item.part === "overtime" ||
    (!extra &&
      item.type === "service" &&
      (item.totalHours === quantity || !Number.isInteger(quantity)));
  const rate =
    item.unitPriceMinor == null
      ? "Rate needed"
      : formatQuotationMoney(item.unitPriceMinor);

  return `${quantity}${hours ? " hr" : ""} × ${rate}`;
}

export function quotationExcessTime(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;

  return [hours && `${hours} hr`, remainder && `${remainder} min`]
    .filter(Boolean)
    .join(" ");
}
