import type {
  QuotationItemInput,
  QuotationPreparation,
} from "@event-management/contracts/quotations";
import type { RecoveredDraftAttempt } from "../../lib/services/quotations/quotation-draft";
import { isEditableQuotationExtra, quotationLineKey } from "./quotation-lines";

type Adjustment = Extract<QuotationItemInput, { type: "fee" | "discount" }>;

export type QuotationDayAdjustmentConflict = {
  id: string;
  local: Adjustment | null;
  saved: Adjustment | null;
};

export type QuotationDayRefresh = {
  items: QuotationItemInput[];
  conflicts: QuotationDayAdjustmentConflict[];
};

function adjustment(item: QuotationItemInput): item is Adjustment {
  return item.type === "fee" || item.type === "discount";
}

function sameItem(
  left: QuotationItemInput | null,
  right: QuotationItemInput | null,
) {
  if (left === right) return true;

  if (!left || !right) return false;

  if (adjustment(left) && adjustment(right))
    return (
      left.type === right.type &&
      left.name === right.name &&
      left.description === right.description &&
      left.fixedPriceMinor === right.fixedPriceMinor
    );

  return (
    left.type === right.type &&
    left.name === right.name &&
    left.description === right.description &&
    left.fixedPriceMinor === right.fixedPriceMinor &&
    left.unitPriceMinor === right.unitPriceMinor &&
    left.quantity === right.quantity &&
    left.totalHours === right.totalHours &&
    left.part === right.part &&
    left.addonId === right.addonId
  );
}

function rawExtraMatches(
  previous: QuotationPreparation,
  latest: QuotationPreparation,
  key: string,
) {
  const before = previous.items.find(
    ({ item }) => quotationLineKey(item) === key,
  )?.item;

  const after = latest.items.find(
    ({ item }) => quotationLineKey(item) === key,
  )?.item;

  return Boolean(
    before &&
    after &&
    isEditableQuotationExtra(before) &&
    isEditableQuotationExtra(after) &&
    before.name === after.name &&
    before.quantity === after.quantity &&
    before.unitPriceMinor === after.unitPriceMinor &&
    before.fixedPriceMinor === after.fixedPriceMinor &&
    before.totalHours === after.totalHours,
  );
}

function mergeAdjustments(
  initialItems: readonly QuotationItemInput[],
  currentItems: readonly QuotationItemInput[],
  savedItems: readonly QuotationItemInput[],
  previousOrigins: Record<string, string> = {},
  savedOrigins: Record<string, string> = {},
) {
  const initial = new Map(
    initialItems
      .filter(adjustment)
      .map((item) => [previousOrigins[item.id] ?? item.id, item]),
  );

  const current = new Map(
    currentItems
      .filter(adjustment)
      .map((item) => [previousOrigins[item.id] ?? item.id, item]),
  );

  const saved = new Map(
    savedItems
      .filter(adjustment)
      .map((item) => [savedOrigins[item.id] ?? item.id, item]),
  );

  const ids = new Set([...initial.keys(), ...current.keys(), ...saved.keys()]);
  const conflicts: QuotationDayAdjustmentConflict[] = [];
  const merged = new Map<string, Adjustment>();

  for (const id of ids) {
    const before = initial.get(id) ?? null;
    const local = current.get(id) ?? null;
    const latest = saved.get(id) ?? null;
    const effectiveId = latest?.id ?? local?.id ?? before?.id ?? id;

    const withEffectiveId = (item: Adjustment | null) =>
      item ? ({ ...item, id: effectiveId } as Adjustment) : null;

    const effectiveLocal = withEffectiveId(local);
    const effectiveLatest = withEffectiveId(latest);
    const localChanged = !sameItem(before, local);
    const savedChanged = !sameItem(before, latest);

    if (!localChanged) {
      if (effectiveLatest) merged.set(effectiveId, effectiveLatest);

      continue;
    }

    if (!savedChanged || sameItem(local, latest)) {
      if (effectiveLocal) merged.set(effectiveId, effectiveLocal);

      continue;
    }

    conflicts.push({
      id: effectiveId,
      local: effectiveLocal,
      saved: effectiveLatest,
    });

    if (effectiveLocal) merged.set(effectiveId, effectiveLocal);
  }

  return { adjustments: merged, conflicts };
}

export function refreshQuotationDay(input: {
  previousPreparation: QuotationPreparation;
  latestPreparation: QuotationPreparation;
  initialItems: readonly QuotationItemInput[];
  currentItems: readonly QuotationItemInput[];
  latestItems?: readonly QuotationItemInput[];
  recoveredAttempt?: RecoveredDraftAttempt;
}): QuotationDayRefresh {
  const {
    previousPreparation,
    latestPreparation,
    initialItems,
    currentItems,
    recoveredAttempt,
  } = input;

  const savedItems =
    input.latestItems ??
    latestPreparation.draft?.items ??
    latestPreparation.items.map(({ item }) => item);

  const previousOrigins = previousPreparation.draft?.adjustmentOrigins;

  const recoveredAdjustments = recoveredAttempt?.adjustments ?? [];

  const savedOrigins = {
    ...latestPreparation.draft?.adjustmentOrigins,
    ...Object.fromEntries(
      recoveredAdjustments.map(({ savedId, item }) => [
        savedId,
        previousOrigins?.[item.id] ?? item.id,
      ]),
    ),
  };

  // A later save can confirm individual rows from the attempt even when the
  // draft as a whole has changed.
  const mergedAdjustments = mergeAdjustments(
    [
      ...(recoveredAttempt?.exact ? [] : initialItems),
      ...recoveredAdjustments.map(({ item }) => item),
    ],
    currentItems,
    savedItems,
    previousOrigins,
    savedOrigins,
  );

  const initialByKey = new Map(
    initialItems.map((item) => [quotationLineKey(item), item]),
  );

  const currentByKey = new Map(
    currentItems.map((item) => [quotationLineKey(item), item]),
  );

  const savedByKey = new Map(
    savedItems.map((item) => [quotationLineKey(item), item]),
  );

  const items = latestPreparation.items.flatMap(({ item: fresh }) => {
    if (adjustment(fresh)) return [];

    const key = quotationLineKey(fresh);

    if (
      !isEditableQuotationExtra(fresh) ||
      !rawExtraMatches(previousPreparation, latestPreparation, key)
    )
      return [fresh];

    const initial = initialByKey.get(key);
    const local = currentByKey.get(key);
    const localChanged = !sameItem(initial ?? null, local ?? null);

    if (localChanged) return local ? [local] : [];

    const saved = savedByKey.get(key);

    if (latestPreparation.draft && !sameItem(initial ?? null, saved ?? null))
      return saved ? [saved] : [];

    return initial ? [initial] : [fresh];
  });

  for (const [id, item] of mergedAdjustments.adjustments) {
    if (!items.some((line) => line.id === id)) items.push(item);
  }

  return {
    items: items.map((item, sortOrder) => ({ ...item, sortOrder })),
    conflicts: mergedAdjustments.conflicts,
  };
}

export function resolveQuotationDayAdjustmentConflict(
  items: readonly QuotationItemInput[],
  conflict: QuotationDayAdjustmentConflict,
  choice: "local" | "saved",
) {
  const selected = conflict[choice];

  const next = items.filter((item) => item.id !== conflict.id);

  if (selected) next.push(selected);

  return next.map((item, sortOrder) => ({ ...item, sortOrder }));
}
