import { z } from "zod";
import { MAX_BOOKING_ADDON_SERVICES } from "./limits/booking-requests.js";
import { MAX_PACKAGE_ADDONS } from "./limits/catalog.js";

export const MAX_QUOTATION_ITEMS = 100;
// Each service can have excess charges and item add-ons; package and venue add their own extras.
const MAX_QUOTATION_EXTRA_LINES =
  (2 + MAX_PACKAGE_ADDONS) * MAX_BOOKING_ADDON_SERVICES +
  MAX_PACKAGE_ADDONS +
  2;
export const MAX_QUOTATION_DESCRIPTION_LENGTH = 4000;
export const MAX_QUOTATION_REASON_LENGTH = 1000;
export const MAX_QUOTATION_AMOUNT_MINOR = Number.MAX_SAFE_INTEGER;
export const MAX_QUOTATION_HOURS = 2147483647;

// Xendit needs at least ten minutes to expiry. Keep a minute for the request.
export const MIN_CHECKOUT_WINDOW_MS = 11 * 60_000;

const id = z.uuid().toLowerCase();

const revision = z.string().min(1).max(100);

const hash = z.string().regex(/^[a-f0-9]{64}$/);

const amount = z.number().int().nonnegative().max(MAX_QUOTATION_AMOUNT_MINOR);

const hours = z.number().int().nonnegative().max(MAX_QUOTATION_HOURS);

const timestamp = z.iso.datetime({ offset: true });

const uniqueIds = z
  .array(id)
  .refine((ids) => new Set(ids).size === ids.length, "IDs must be unique");

export const quotationStatusSchema = z.enum([
  "draft",
  "sent",
  "superseded",
  // A sent quote whose event days changed; the customer can no longer respond.
  "outdated",
]);

export const quotationItemTypeSchema = z.enum([
  "package",
  "venue",
  "service",
  "fee",
  "discount",
]);

export const quotationItemPartSchema = z.enum([
  "base",
  "guests",
  "hours",
  "item",
  "overtime",
]);

const quantityLimit = 100_000_000;

const lineFields = {
  part: quotationItemPartSchema.nullable(),
  addonId: id.nullable(),
  quantity: z
    .number()
    .positive()
    .lt(quantityLimit)
    .refine(
      (value) => Number(value.toFixed(4)) === value,
      "Use at most four decimal places",
    ),
  unitPriceMinor: amount.nullable(),
};

export function quotationExtraAmountMatches(
  quantity: number | undefined,
  unitPriceMinor: number | null | undefined,
  fixedPriceMinor: number | null,
) {
  return (
    quantity !== undefined &&
    Number.isSafeInteger(quantity) &&
    quantity > 0 &&
    quantity < quantityLimit &&
    unitPriceMinor != null &&
    Number.isSafeInteger(unitPriceMinor) &&
    unitPriceMinor >= 0 &&
    fixedPriceMinor !== null &&
    BigInt(quantity) * BigInt(unitPriceMinor) === BigInt(fixedPriceMinor)
  );
}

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
  part: lineFields.part.optional(),
  addonId: lineFields.addonId.optional(),
  quantity: lineFields.quantity.optional(),
  unitPriceMinor: lineFields.unitPriceMinor.optional(),
  name: z.string().trim().min(1).max(MAX_QUOTATION_DESCRIPTION_LENGTH),
  description: z
    .string()
    .trim()
    .max(MAX_QUOTATION_DESCRIPTION_LENGTH)
    .nullable(),
  fixedPriceMinor: amount.nullable(),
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
  .max(MAX_QUOTATION_ITEMS + MAX_QUOTATION_EXTRA_LINES)
  .refine(
    (items) =>
      items.filter(({ part }) => !part || part === "base").length <=
      MAX_QUOTATION_ITEMS,
    `Use at most ${MAX_QUOTATION_ITEMS} base lines, fees and discounts`,
  )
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
  revisionReason: z
    .string()
    .trim()
    .min(1)
    .max(MAX_QUOTATION_REASON_LENGTH)
    .nullable(),
  items: quotationInputItemsSchema,
};

// Saving a draft never resolves pending reviews.
export const saveQuotationDraftSchema = z
  .strictObject({
    ...draftFields,
    reviewed: z.boolean(),
  })
  .superRefine(({ items }, ctx) => {
    for (const [index, item] of items.entries()) {
      if (
        item.part &&
        item.part !== "base" &&
        !quotationExtraAmountMatches(
          item.quantity,
          item.unitPriceMinor,
          item.fixedPriceMinor,
        )
      )
        ctx.addIssue({
          code: "custom",
          path: [
            "items",
            index,
            item.unitPriceMinor == null ? "unitPriceMinor" : "fixedPriceMinor",
          ],
          message:
            item.unitPriceMinor == null
              ? `Set a rate for ${item.name}, or remove it.`
              : "Extra amounts must equal a whole quantity times the unit price",
        });
    }
  });

const expiryDays = z
  .union([
    z.literal(1),
    z.literal(3),
    z.literal(7),
    z.literal(14),
    z.literal(21),
  ])
  .nullable();

const value = z
  .number()
  .positive()
  .refine(
    (n) =>
      Math.abs(n * 100 - Math.round(n * 100)) < 1e-7 &&
      Number.isSafeInteger(Math.round(n * 100)),
    "Use at most two decimal places",
  );

export const sendQuotationSchema = z
  .strictObject({
    requestId: id,
    days: z
      .array(
        z.strictObject({
          eventDayId: id,
          expectedDraftRevision: id,
          expectedPendingReviewIds: uniqueIds,
        }),
      )
      .min(1)
      .refine(
        (days) => new Set(days.map((d) => d.eventDayId)).size === days.length,
        "Each day must appear once",
      ),
    expiryDays,
    // A down payment on a newly sent quotation must be paid before confirmation.
    downPayment: z
      .discriminatedUnion("type", [
        z.strictObject({
          type: z.literal("percentage"),
          value: value.max(100),
        }),
        z.strictObject({ type: z.literal("fixed"), value }),
      ])
      .nullable(),
    autoConfirm: z.boolean().optional(),
    // Applies the booking's earlier verified payments. The amount the organizer
    // previewed must still match.
    previousPaymentMinor: amount.positive().optional(),
  })
  .superRefine(({ downPayment, expiryDays, autoConfirm }, ctx) => {
    if (downPayment && expiryDays === null)
      ctx.addIssue({
        code: "custom",
        path: ["expiryDays"],
        message:
          "Set how long the quotation is valid to require a down payment",
      });

    if (autoConfirm && !downPayment)
      ctx.addIssue({
        code: "custom",
        path: ["autoConfirm"],
        message: "Automatic confirmation needs a required down payment",
      });
  });

const customerResponse = z.enum(["accepted", "declined", "changes_requested"]);

export const quotationResponseSchema = z
  .strictObject({
    action: customerResponse.or(z.literal("withdraw")),
    message: draftFields.revisionReason,
  })
  .refine(
    ({ action, message }) =>
      action === "changes_requested"
        ? !!message
        : action === "declined" || message === null,
    "Describe the change you need",
  );

export type QuotationResponseInput = z.infer<typeof quotationResponseSchema>;

export const keepQuotationSchema = z.strictObject({
  eventDayId: id,
  quotationId: id,
  expectedQuotationUpdatedAt: revision,
  expectedPendingReviewIds: uniqueIds,
});

export const quotationDraftSchema = z.strictObject({
  eventDayId: id,
  revision: id,
  reviewedAt: timestamp.nullable(),
  items: quotationInputItemsSchema,
  // Persisted draft adjustment ID to the issued adjustment it inherited.
  adjustmentOrigins: z.record(id, id).optional(),
  // Persisted draft adjustment ID to the input ID used when it was created.
  adjustmentInputIds: z.record(id, id).optional(),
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
    // Server-classified hard blockers. Older responses use blockers only.
    blockingMessages: z.array(z.string()).optional(),
    // Total the customer already accepted for a scheduled day.
    agreedAmountMinor: amount.nullable(),
    unpricedVenueExcessMinutes: z.int().nonnegative(),
    unavailablePackageAddonCount: z.int().nonnegative().optional(),
    unchangedExtraKeys: z.array(z.string()).optional(),
    draft: quotationDraftSchema.nullable(),
    draftNeedsRefresh: z.boolean().optional(),
    items: z.array(quotationEstimateItemSchema),
  })
  .refine(
    ({ eventDayId, draft }) => !draft || draft.eventDayId === eventDayId,
    { message: "Draft must belong to the selected day", path: ["draft"] },
  );

const sentItemFields = {
  ...itemFields,
  ...lineFields,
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

export const quotationPaymentSchema = z.strictObject({
  // Sent with a down payment that must be paid before confirmation.
  required: z.boolean(),
  autoConfirm: z.boolean(),
  // Earlier verified payments the organizer applied to this version.
  appliedCreditMinor: amount,
  // Verified payments made for this version.
  paidMinor: amount,
  // Still to collect before the booking can be confirmed.
  dueMinor: amount,
  // Booking total left after the down payment and payments.
  balanceMinor: amount,
  // Payments above the total, for the organizer to review. Nothing is refunded.
  excessMinor: amount,
  // Verified payments on this booking that do not count toward this version.
  unappliedMinor: amount,
  // A provider checkout for this version is live or awaiting verification.
  pendingCheckout: z.boolean().optional(),
  // When the customer's open checkout ends. Its venue time is held until then.
  checkoutEndsAt: timestamp.nullable().optional(),
  // That checkout can be reopened, even with too little time left for a new one.
  canResume: z.boolean().optional(),
  // Paid for this version after its venue time was taken. Already included in
  // unappliedMinor. The organizer must review it before the customer pays again.
  venueUnavailableMinor: amount.optional(),
  canPay: z.boolean(),
});

export function quotationHasExpired(
  quote: {
    status: string;
    expiresAt: string | null;
    customerResponse: string | null;
    withdrawnAt: string | null;
    payment?: {
      required: boolean;
      dueMinor: number;
      pendingCheckout?: boolean;
    };
  },
  now = Date.now(),
) {
  if (
    quote.status !== "sent" ||
    !quote.expiresAt ||
    Date.parse(quote.expiresAt) > now
  )
    return false;

  return (
    !quote.customerResponse ||
    (quote.customerResponse === "accepted" &&
      quote.payment?.required === true &&
      quote.payment.dueMinor > 0 &&
      !quote.withdrawnAt &&
      !quote.payment.pendingCheckout)
  );
}

export const bookingCheckoutSchema = z.strictObject({
  checkoutUrl: z.url(),
  expiresAt: timestamp,
});

// Public quotation contains no organizer review snapshots or actor identities.
// Quote snapshots never include operational instructions.
export const quotationVenueSnapshotSchema = z.discriminatedUnion("venueKind", [
  z.strictObject({ venueKind: z.literal("included"), venueName: z.string() }),
  z.strictObject({ venueKind: z.literal("separate"), venueName: z.string() }),
  z.strictObject({
    venueKind: z.literal("customer_provided"),
    venueName: z.string(),
    address: z.string(),
  }),
  z.strictObject({ venueKind: z.literal("help_requested") }),
  z.strictObject({ venueKind: z.literal("none") }),
]);

export type QuotationVenueSnapshot = z.infer<
  typeof quotationVenueSnapshotSchema
>;

export const quotationSchema = z.strictObject({
  id,
  eventDayId: id,
  version: z.number().int().positive(),
  currency: z.literal("PHP"),
  status: z.enum(["sent", "superseded", "outdated"]),
  previousQuotationId: id.nullable(),
  revisionReason: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  sentAt: timestamp,
  supersededAt: timestamp.nullable(),
  items: z.array(quotationItemSchema),
  totalAmountMinor: amount,
});

export const bookingQuotationSchema = quotationSchema
  .omit({ eventDayId: true, revisionReason: true, items: true })
  .extend({
    status: z.enum(["sent", "superseded", "outdated"]),
    bookingRequestId: id,
    expiredAt: timestamp.nullable(),
    days: z
      .array(
        quotationSchema.extend({
          eventDate: z.iso.date(),
          guestCount: z.int().nullable(),
          startsAt: timestamp.nullable(),
          endsAt: timestamp.nullable(),
          setup: z.string().nullable(),
          // The sent snapshot excludes private operational instructions.
          venue: quotationVenueSnapshotSchema.optional(),
          // An unconfirmed offer can propose a different price for a scheduled day.
          agreedAmountMinor: amount.optional(),
        }),
      )
      .min(1),
    downPaymentMinor: amount.nullable(),
    payment: quotationPaymentSchema,
    expiryDays,
    expiresAt: timestamp.nullable(),
    evaluatedAt: timestamp.optional(),
    customerResponse: customerResponse.nullable(),
    responseMessage: z.string().nullable(),
    respondedAt: timestamp.nullable(),
    withdrawnAt: timestamp.nullable(),
    canRespond: z.boolean(),
    canWithdraw: z.boolean(),
  })
  .refine(
    ({ status, expiredAt }) => (status === "outdated") === (expiredAt !== null),
    "Only outdated quotations have an expiry time",
  );

export type BookingQuotation = z.infer<typeof bookingQuotationSchema>;

export type QuotationPayment = z.infer<typeof quotationPaymentSchema>;

export type BookingCheckout = z.infer<typeof bookingCheckoutSchema>;

export const quotationHistorySchema = z
  .strictObject({
    bookingRequestId: id,
    quotations: z.array(bookingQuotationSchema),
    currentOffer: bookingQuotationSchema.nullable(),
    nextCursor: z.string().nullable(),
  })
  .refine(
    ({ bookingRequestId, quotations, currentOffer }) =>
      quotations.every((q) => q.bookingRequestId === bookingRequestId) &&
      (!currentOffer ||
        (currentOffer.bookingRequestId === bookingRequestId &&
          currentOffer.status === "sent")),
    "Quotation history must belong to the selected booking",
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
