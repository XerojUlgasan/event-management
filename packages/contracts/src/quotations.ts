import { z } from "zod";

export const MAX_QUOTATION_ITEMS = 100;
export const MAX_QUOTATION_DESCRIPTION_LENGTH = 4000;
export const MAX_QUOTATION_REASON_LENGTH = 1000;
export const MAX_QUOTATION_AMOUNT_MINOR = Number.MAX_SAFE_INTEGER;
export const MAX_QUOTATION_HOURS = 2147483647;

const id = z.uuid().toLowerCase();

const revision = z.string().min(1).max(100);

const hash = z.string().regex(/^[a-f0-9]{64}$/);

const amount = z.number().int().nonnegative().max(MAX_QUOTATION_AMOUNT_MINOR);

const hours = z.number().int().nonnegative().max(MAX_QUOTATION_HOURS);

const timestamp = z.iso.datetime({ offset: true });

const uniqueIds = z
  .array(id)
  .refine((ids) => new Set(ids).size === ids.length, "IDs must be unique");

export const quotationStatusSchema = z.enum(["draft", "sent", "superseded"]);

export const quotationItemTypeSchema = z.enum([
  "package",
  "venue",
  "service",
  "fee",
  "discount",
]);

export const quotationChangeTypeSchema = z.enum([
  "venue",
  "package",
  "service",
  "schedule",
  "guest_count",
  "setup",
]);

export const quotationReviewStatusSchema = z.enum([
  "pending",
  "no_revision_needed",
  "revised",
]);

// Separate catalog references prevent a line from pointing to the wrong kind.
const itemReferences = [
  {
    type: z.literal("package"),
    packageId: id,
    venueId: z.null(),
    serviceId: z.null(),
  },
  {
    type: z.literal("venue"),
    packageId: z.null(),
    venueId: id,
    serviceId: z.null(),
  },
  {
    type: z.literal("service"),
    packageId: z.null(),
    venueId: z.null(),
    serviceId: id,
  },
  {
    type: z.literal("fee"),
    packageId: z.null(),
    venueId: z.null(),
    serviceId: z.null(),
  },
  {
    type: z.literal("discount"),
    packageId: z.null(),
    venueId: z.null(),
    serviceId: z.null(),
  },
] as const;

const itemFields = {
  id,
  name: z.string().trim().min(1).max(MAX_QUOTATION_DESCRIPTION_LENGTH),
  description: z
    .string()
    .trim()
    .max(MAX_QUOTATION_DESCRIPTION_LENGTH)
    .nullable(),
  fixedPriceMinor: amount.nullable(),
  includedHours: hours.nullable(),
  hourlyRateMinor: amount.nullable(),
  totalHours: hours.nullable(),
  sortOrder: z.number().int().nonnegative().max(2147483647),
};

// These are inputs to server pricing, not client-calculated line totals.
export const quotationItemInputSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...itemFields, ...itemReferences[0] }),
  z.strictObject({ ...itemFields, ...itemReferences[1] }),
  z.strictObject({ ...itemFields, ...itemReferences[2] }),
  z.strictObject({ ...itemFields, ...itemReferences[3] }),
  z.strictObject({ ...itemFields, ...itemReferences[4] }),
]);

export const quotationInputItemsSchema = z
  .array(quotationItemInputSchema)
  .max(MAX_QUOTATION_ITEMS)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Item IDs must be unique",
  );

const sourceFields = {
  eventDayId: id,
  expectedScopeRevision: hash,
  expectedPricingRevision: hash,
  expectedDayUpdatedAt: revision,
  currentOffer: z.strictObject({ id, updatedAt: revision }).nullable(),
};

const draftFields = {
  ...sourceFields,
  expectedDraftRevision: id.nullable(),
  terms: z.string().trim().max(MAX_QUOTATION_DESCRIPTION_LENGTH).nullable(),
  revisionReason: z
    .string()
    .trim()
    .min(1)
    .max(MAX_QUOTATION_REASON_LENGTH)
    .nullable(),
  items: quotationInputItemsSchema,
};

// Saving a draft never resolves pending reviews.
export const saveQuotationDraftSchema = z.strictObject(draftFields);

export const sendQuotationSchema = z.strictObject({
  ...draftFields,
  requestId: id,
  expectedPendingReviewIds: uniqueIds,
});

export const keepQuotationSchema = z.strictObject({
  eventDayId: id,
  quotationId: id,
  expectedQuotationUpdatedAt: revision,
  expectedPendingReviewIds: uniqueIds,
});

export const quotationDraftSchema = z.strictObject({
  eventDayId: id,
  revision: id,
  items: quotationInputItemsSchema,
  terms: z.string().nullable(),
  revisionReason: z.string().nullable(),
});

// Preparation can contain unresolved rates or hours. Sent lines cannot.
export const quotationEstimateItemSchema = z.strictObject({
  item: quotationItemInputSchema,
  amountMinor: amount.nullable(),
  blockers: z.array(z.string()),
});

export const quotationPreparationSchema = z
  .strictObject({
    ...sourceFields,
    bookingRequestId: id,
    blockers: z.array(z.string()),
    draft: quotationDraftSchema.nullable(),
    items: z.array(quotationEstimateItemSchema),
  })
  .refine(
    ({ eventDayId, draft }) => !draft || draft.eventDayId === eventDayId,
    { message: "Draft must belong to the selected day", path: ["draft"] },
  );

const sentItemFields = {
  ...itemFields,
  fixedPriceMinor: amount,
  amountMinor: amount,
};

export const quotationItemSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...sentItemFields, ...itemReferences[0] }),
  z.strictObject({ ...sentItemFields, ...itemReferences[1] }),
  z.strictObject({ ...sentItemFields, ...itemReferences[2] }),
  z.strictObject({ ...sentItemFields, ...itemReferences[3] }),
  z.strictObject({ ...sentItemFields, ...itemReferences[4] }),
]);

// Public quotation contains no organizer review snapshots or actor identities.
export const quotationSchema = z.strictObject({
  id,
  eventDayId: id,
  version: z.number().int().positive(),
  currency: z.literal("PHP"),
  status: z.enum(["sent", "superseded"]),
  terms: z.string().nullable(),
  previousQuotationId: id.nullable(),
  revisionReason: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  sentAt: timestamp,
  supersededAt: timestamp.nullable(),
  items: z.array(quotationItemSchema),
  totalAmountMinor: amount,
});

export const quotationHistorySchema = z
  .strictObject({
    eventDayId: id,
    quotations: z.array(quotationSchema),
    currentOffer: quotationSchema.nullable(),
    nextCursor: z.string().nullable(),
  })
  .refine(
    ({ eventDayId, quotations, currentOffer }) =>
      quotations.every((quotation) => quotation.eventDayId === eventDayId) &&
      (!currentOffer ||
        (currentOffer.eventDayId === eventDayId &&
          currentOffer.status === "sent")),
    "Quotation history and current offer must belong to the selected day",
  );

// Only organizer endpoints may return change snapshots and reviewer identities.
// OpenAPI describes the object from the input schema. Runtime parsing also
// checks that the values are JSON, including nested records and arrays.
const snapshot = z
  .record(z.string(), z.unknown())
  .pipe(z.record(z.string(), z.json()));

export const quotationReviewSchema = z
  .strictObject({
    id,
    quotationId: id,
    changeType: quotationChangeTypeSchema,
    previousSnapshot: snapshot,
    currentSnapshot: snapshot,
    status: quotationReviewStatusSchema,
    changedBy: id,
    reviewedBy: id.nullable(),
    reviewedAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .refine(
    (review) =>
      review.status === "pending"
        ? review.reviewedBy === null && review.reviewedAt === null
        : review.reviewedBy !== null && review.reviewedAt !== null,
    "Review status and reviewer must agree",
  );

export const organizerQuotationComparisonSchema = z
  .strictObject({
    eventDayId: id,
    quotation: quotationSchema,
    reviews: z.array(quotationReviewSchema),
  })
  .refine(
    ({ quotation, reviews, eventDayId }) =>
      quotation.eventDayId === eventDayId &&
      reviews.every((review) => review.quotationId === quotation.id),
    "Reviews must belong to this day and quotation",
  );

export type QuotationStatus = z.infer<typeof quotationStatusSchema>;

export type QuotationItemType = z.infer<typeof quotationItemTypeSchema>;

export type QuotationItemInput = z.infer<typeof quotationItemInputSchema>;

export type QuotationItem = z.infer<typeof quotationItemSchema>;

export type QuotationDraft = z.infer<typeof quotationDraftSchema>;

export type QuotationPreparation = z.infer<typeof quotationPreparationSchema>;

export type Quotation = z.infer<typeof quotationSchema>;

export type QuotationHistory = z.infer<typeof quotationHistorySchema>;

export type QuotationReview = z.infer<typeof quotationReviewSchema>;

export type OrganizerQuotationComparison = z.infer<
  typeof organizerQuotationComparisonSchema
>;

export type SaveQuotationDraftInput = z.infer<typeof saveQuotationDraftSchema>;

export type SendQuotationInput = z.infer<typeof sendQuotationSchema>;

export type KeepQuotationInput = z.infer<typeof keepQuotationSchema>;

export function quotationItemAmount(
  item: Pick<
    QuotationItemInput,
    | "type"
    | "fixedPriceMinor"
    | "includedHours"
    | "hourlyRateMinor"
    | "totalHours"
  >,
): number | null {
  const fixed = item.fixedPriceMinor;

  if (fixed === null) return null;

  if (item.type !== "service") {
    if (
      item.includedHours !== null ||
      item.hourlyRateMinor !== null ||
      item.totalHours !== null
    )
      return null;

    return fixed;
  }

  if (
    (item.hourlyRateMinor !== null || item.includedHours !== null) &&
    item.totalHours === null
  )
    return null;

  if (
    item.includedHours !== null &&
    item.hourlyRateMinor === null &&
    item.totalHours !== null &&
    item.totalHours > item.includedHours
  )
    return null;

  const extra = Math.max(0, (item.totalHours ?? 0) - (item.includedHours ?? 0));
  const total =
    BigInt(fixed) + BigInt(extra) * BigInt(item.hourlyRateMinor ?? 0);

  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}
