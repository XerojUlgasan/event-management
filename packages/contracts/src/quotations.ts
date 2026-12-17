import type { EventScope } from "./inquiry-confirmation.js";

export type QuotationDirection = "add" | "deduct";

export type QuotationKind =
  "addition" | "deduction" | "substitution" | "adjustment";

export type QuotationStatus = "draft" | "sent" | "superseded";

export type ManualQuotationItem = {
  type?: never;
  catalogItemId?: never;
  eventDayIds?: never;
  id: string;
  direction: QuotationDirection;
  kind: QuotationKind;
  description: string;
  amountMinor: number;
  serviceId: string | null;
  /** Missing or null applies to the whole booking. */
  eventDayId?: string | null;
  addon?: never;
};

export type QuotationAddonSource = {
  packageId: string | null;
  addonId: string;
  fixedPriceMinor: number | null;
  includedHours: number | null;
  hourlyRateMinor: number | null;
};

export type QuotationAddonTerms = {
  fixedPriceOverrideMinor: number | null;
  hourlyRateOverrideMinor: number | null;
  /** Extra hours for fixed pricing, booked hours for hourly-only pricing. */
  hours: number | null;
};

export type QuotationAddonItem = {
  type?: never;
  catalogItemId?: never;
  eventDayIds?: never;
  id: string;
  direction: "add";
  kind: "addition";
  description: string;
  amountMinor: number | null;
  serviceId: string;
  eventDayId?: never;
  addon: QuotationAddonTerms & {
    source: QuotationAddonSource;
    /** Total booked hours. Older delivered items only stored billed hours. */
    totalHours?: number | null;
    requiresRemoval?: "included" | "archived";
  };
};

type PlanningQuotationItem = {
  id: string;
  description: string;
  eventDayIds: string[];
  kind?: never;
  serviceId?: never;
  addon?: never;
  eventDayId?: never;
};

export type QuotationServicePricing = {
  fixedPriceMinor: number | null;
  includedHours: number | null;
  hourlyRateMinor: number | null;
  totalHours: number | null;
  billableHours: number | null;
};

export type CalculatedQuotationItem = PlanningQuotationItem & {
  catalogItemId: string;
  direction: "add";
  amountMinor: number | null;
} & (
    | { type: "package" | "venue" }
    | { type: "service"; pricing: QuotationServicePricing }
  );

export type QuotationAdjustment = PlanningQuotationItem & {
  type: "adjustment";
  catalogItemId: null;
  direction: QuotationDirection;
  amountMinor: number;
};

export type QuotationItem =
  | ManualQuotationItem
  | QuotationAddonItem
  | CalculatedQuotationItem
  | QuotationAdjustment;

export type QuotationReviewItem =
  | CalculatedQuotationItem
  | QuotationAdjustment
  | (Pick<
      QuotationItem,
      "id" | "description" | "direction" | "amountMinor" | "eventDayId"
    > & { type?: never; eventDayIds?: never });

export type QuotationItemInput =
  (ManualQuotationItem & { serviceId: null }) | QuotationAdjustment;

export function quotationItemDayIds(item: QuotationItem): string[] {
  return item.eventDayIds ?? (item.eventDayId ? [item.eventDayId] : []);
}

type QuotationOfferRevision = { id: string; updatedAt: string };

type QuotationSource = {
  expectedScopeRevision: string;
  expectedPricingRevision: string;
  repriceItems?: string[];
  expectedBookingUpdatedAt: string;
  packageId: string | null;
  expectedPackageUpdatedAt: string | null;
  currentOffer: QuotationOfferRevision | null;
};

export function hasPricedQuotationItem(items: readonly QuotationItem[]) {
  return items.some(
    (item) => item.direction === "add" && (item.amountMinor ?? 0) > 0,
  );
}

export type QuotationPreparation = QuotationSource & {
  repricableItemIds?: string[];
  dayBlockers?: Record<string, string>;
  blockers?: string[];
  draft?: QuotationDraft | null;
  scope?: EventScope;
  bookingRequestId: string;
  baseAmountMinor: number;
  items: QuotationItem[];
};

export type SendQuotationInput = QuotationSource & {
  expectedDraftRevision?: string | null;
  terms?: string | null;
  requestId: string;
  revisionReason: string | null;
  items: QuotationItemInput[];
};

export type QuotationDraft = {
  revision: string;
  items: QuotationItemInput[];
  terms: string | null;
  revisionReason: string | null;
  repriceItems?: string[];
};

export type Quotation = {
  scope?: EventScope | null;
  id: string;
  bookingRequestId: string;
  version: number;
  currency: "PHP";
  baseAmountMinor: number;
  totalAmountMinor: number;
  status: QuotationStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  supersededAt: string | null;
  offeredPackageId: string | null;
  adjustmentsReviewed: boolean;
  previousQuotationId: string | null;
  revisionReason: string | null;
  items: QuotationItem[];
};

export const MAX_QUOTATION_ITEMS = 100;
export const MAX_QUOTATION_DESCRIPTION_LENGTH = 4000;
export const MAX_QUOTATION_REASON_LENGTH = 1000;
export const MAX_QUOTATION_AMOUNT_MINOR = 2147483647;
export const MAX_QUOTATION_HOURS = 2147483647;

type QuotationAddonAmount =
  | { status: "ready"; amountMinor: number }
  | { status: "pending" | "out_of_range"; amountMinor: null };

export function calculateQuotationAddonAmount({
  source,
  fixedPriceOverrideMinor,
  hourlyRateOverrideMinor,
  hours,
}: QuotationAddonItem["addon"]): QuotationAddonAmount {
  const fixed = source.includedHours !== null;
  const base = fixed ? (fixedPriceOverrideMinor ?? source.fixedPriceMinor) : 0;
  const rate = hourlyRateOverrideMinor ?? source.hourlyRateMinor;
  const billableHours = hours ?? 0;

  const invalidOverride = [
    fixedPriceOverrideMinor,
    hourlyRateOverrideMinor,
  ].some(
    (value) =>
      value !== null &&
      (!Number.isSafeInteger(value) ||
        value < 0 ||
        value > MAX_QUOTATION_AMOUNT_MINOR),
  );

  if (
    invalidOverride ||
    (!fixed && fixedPriceOverrideMinor !== null) ||
    !Number.isSafeInteger(billableHours) ||
    billableHours < 0 ||
    billableHours > MAX_QUOTATION_HOURS
  )
    return { status: "out_of_range", amountMinor: null };

  if (
    base === null ||
    (!fixed && !billableHours) ||
    (billableHours && rate === null)
  )
    return { status: "pending", amountMinor: null };

  // Check the bound before multiplying. Source rates can exceed the quote limit.
  if (
    base > MAX_QUOTATION_AMOUNT_MINOR ||
    (billableHours > 0 &&
      (rate ?? 0) >
        Math.floor((MAX_QUOTATION_AMOUNT_MINOR - base) / billableHours))
  )
    return { status: "out_of_range", amountMinor: null };

  return { status: "ready", amountMinor: base + billableHours * (rate ?? 0) };
}
