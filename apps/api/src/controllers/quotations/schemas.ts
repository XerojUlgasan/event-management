import { eventScopeSchema } from "@event-management/contracts/inquiry-confirmation";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  MAX_QUOTATION_HOURS,
  MAX_QUOTATION_ITEMS,
  MAX_QUOTATION_REASON_LENGTH,
} from "@event-management/contracts/quotations";
import { z } from "@hono/zod-openapi";

export const idParams = z.object({ id: z.string().uuid() });

const revision = z.string().min(1).max(100);

const itemIdentity = {
  id: z.string().uuid(),
  description: z.string().trim().min(1).max(MAX_QUOTATION_DESCRIPTION_LENGTH),
};

const quotationAmount = z.number().int().min(0).max(MAX_QUOTATION_AMOUNT_MINOR);

const eventDayId = z.string().uuid();

const uniqueIds = z
  .array(eventDayId.toLowerCase())
  .refine((ids) => new Set(ids).size === ids.length, "IDs must be unique");

const canonicalItemFields = {
  ...itemIdentity,
  eventDayIds: uniqueIds,
};

const adjustmentItemSchema = z.strictObject({
  ...canonicalItemFields,
  type: z.literal("adjustment"),
  catalogItemId: z.null(),
  direction: z.enum(["add", "deduct"]),
  amountMinor: quotationAmount.min(1),
});

const calculatedItemFields = {
  ...canonicalItemFields,
  catalogItemId: z.string().uuid(),
  direction: z.literal("add"),
  amountMinor: quotationAmount.nullable(),
};

const serviceRate = z.number().int().nonnegative().max(214748364700).nullable();

const serviceHours = z.number().int().positive().max(MAX_QUOTATION_HOURS);

const calculatedItemSchema = z.union([
  z.strictObject({
    ...calculatedItemFields,
    type: z.enum(["package", "venue"]),
  }),
  z.strictObject({
    ...calculatedItemFields,
    type: z.literal("service"),
    pricing: z.strictObject({
      fixedPriceMinor: serviceRate,
      includedHours: serviceHours.nullable(),
      hourlyRateMinor: serviceRate,
      totalHours: serviceHours.nullable(),
      billableHours: z
        .number()
        .int()
        .min(0)
        .max(MAX_QUOTATION_HOURS)
        .nullable(),
    }),
  }),
]);

const manualItemSchema = z.strictObject({
  ...itemIdentity,
  direction: z.enum(["add", "deduct"]),
  kind: z.enum(["addition", "deduction", "substitution", "adjustment"]),
  amountMinor: quotationAmount.min(1),
  serviceId: z.string().uuid().nullable(),
  eventDayId: eventDayId.nullable().optional(),
});

const addonTermsSchema = z.strictObject({
  fixedPriceOverrideMinor: quotationAmount.nullable(),
  hourlyRateOverrideMinor: quotationAmount.nullable(),
  hours: z.number().int().min(0).max(MAX_QUOTATION_HOURS).nullable(),
  totalHours: z
    .number()
    .int()
    .positive()
    .max(MAX_QUOTATION_HOURS)
    .nullable()
    .optional(),
});

const addonItemSchema = z.strictObject({
  ...itemIdentity,
  direction: z.literal("add"),
  kind: z.literal("addition"),
  amountMinor: quotationAmount.nullable(),
  serviceId: z.string().uuid(),
  addon: addonTermsSchema.extend({
    source: z.strictObject({
      packageId: z.string().uuid().nullable(),
      addonId: z.string().uuid(),
      fixedPriceMinor: z.number().int().positive().nullable(),
      includedHours: z
        .number()
        .int()
        .positive()
        .max(MAX_QUOTATION_HOURS)
        .nullable(),
      hourlyRateMinor: z.number().int().positive().nullable(),
    }),
    requiresRemoval: z.enum(["included", "archived"]).optional(),
  }),
});

export const itemSchema = z.union([
  manualItemSchema
    .extend({ serviceId: manualItemSchema.shape.serviceId.default(null) })
    .refine(
      (item) => item.eventDayId === undefined || item.serviceId === null,
      "Service-linked items cannot have an event day ID",
    ),
  addonItemSchema,
  calculatedItemSchema,
  adjustmentItemSchema,
]);

const itemInputSchema = manualItemSchema.extend({
  serviceId: z.null(),
  eventDayId: eventDayId.toLowerCase().nullable().optional(),
});

export const quotationInputItemsSchema = z
  .array(z.union([adjustmentItemSchema, itemInputSchema]))
  .max(MAX_QUOTATION_ITEMS)
  .refine(
    (items) =>
      new Set(items.map((i) => i.id.toLowerCase())).size === items.length,
    "Item IDs must be unique",
  );

const itemResponseSchema = z.union([
  manualItemSchema.extend({
    description: z.string(),
    amountMinor: quotationAmount,
  }),
  addonItemSchema,
  calculatedItemSchema,
  adjustmentItemSchema,
]);

export const quotationReviewItemSchema = z.union([
  calculatedItemSchema,
  adjustmentItemSchema,
  z.strictObject({
    id: z.uuid(),
    description: z.string(),
    direction: z.enum(["add", "deduct"]),
    amountMinor: quotationAmount.nullable(),
    eventDayId: eventDayId.nullable().optional(),
  }),
]);

const repriceItems = uniqueIds
  .refine((ids) => ids.length <= MAX_QUOTATION_ITEMS)
  .optional();

export const prepareQuery = z.object({
  repriceItem: z
    .union([z.string(), z.array(z.string())])
    .transform((value) => {
      if (value === "") return [];

      return typeof value === "string" ? [value] : value;
    })
    .pipe(repriceItems.unwrap())
    .optional(),
});

const sourceFields = {
  expectedScopeRevision: z.string().regex(/^[a-f0-9]{64}$/),
  expectedPricingRevision: z.string().regex(/^[a-f0-9]{64}$/),
  repriceItems,
  expectedBookingUpdatedAt: revision,
  packageId: z.string().uuid().nullable(),
  expectedPackageUpdatedAt: revision.nullable(),
  currentOffer: z
    .strictObject({ id: z.string().uuid(), updatedAt: revision })
    .nullable(),
};

export const sendBody = z.strictObject({
  expectedDraftRevision: z.uuid().nullable().optional(),
  terms: z.string().trim().max(4000).nullable().optional(),
  ...sourceFields,
  requestId: z.string().uuid(),
  revisionReason: z
    .string()
    .trim()
    .min(1)
    .max(MAX_QUOTATION_REASON_LENGTH)
    .nullable(),
  items: quotationInputItemsSchema,
});

export const privateDraftSchema = sendBody
  .pick({ items: true, terms: true, revisionReason: true, repriceItems: true })
  .extend({
    revision: z.uuid(),
    terms: z.string().nullable(),
  });

export const saveDraftBody = sendBody.omit({ requestId: true }).extend({
  expectedDraftRevision: z.uuid().nullable(),
});

export const preparationSchema = z.object({
  repricableItemIds: z.array(z.uuid()).optional(),
  dayBlockers: z.record(z.string().uuid(), z.string()).optional(),
  blockers: z.array(z.string()).optional(),
  draft: privateDraftSchema.nullable().optional(),
  scope: eventScopeSchema.optional(),
  ...sourceFields,
  bookingRequestId: z.string().uuid(),
  baseAmountMinor: quotationAmount,
  items: z.array(itemResponseSchema),
});

export const quotationSchema = z.object({
  scope: eventScopeSchema.nullable().optional(),
  id: z.string().uuid(),
  bookingRequestId: z.string().uuid(),
  version: z.number().int(),
  currency: z.literal("PHP"),
  baseAmountMinor: z.number().int(),
  totalAmountMinor: z.number().int(),
  status: z.enum(["draft", "sent", "superseded"]),
  createdBy: z.string().uuid(),
  createdAt: z.string(),
  updatedAt: z.string(),
  sentAt: z.string().nullable(),
  supersededAt: z.string().nullable(),
  offeredPackageId: z.string().uuid().nullable(),
  adjustmentsReviewed: z.boolean(),
  previousQuotationId: z.string().uuid().nullable(),
  revisionReason: z.string().nullable(),
  items: z.array(itemResponseSchema),
});
