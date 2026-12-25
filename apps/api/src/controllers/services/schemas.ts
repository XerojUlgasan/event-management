import { sectionsSchema } from "../packages/schemas.js";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { z } from "@hono/zod-openapi";
import { EVENT_TYPES } from "@event-management/contracts/catalog-filters";
import {
  ACTIVE_SERVICE_PRICING_MODES,
  serviceCategorySchema,
  serviceRateUnitSchema,
} from "@event-management/contracts/catalog-service-terms";
import {
  catalogGalleryImageSchema,
  galleryMediaIdsSchema,
} from "@event-management/contracts/catalog-media";

const eventTypeSchema = z.enum(EVENT_TYPES).nullable().optional();

const text = z.string().trim().min(1).max(MAX_CATALOG_TEXT_LENGTH);

const positiveInt = z.number().int().positive().max(2147483647);

const optionalPositiveInt = positiveInt.nullable().optional();

const optionalMinor = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .nullable()
  .optional();

export const contentSchema = z.object({
  name: text,
  hourlyRatePesos: z
    .number()
    .int()
    .positive()
    .max(2147483647)
    .nullable()
    .optional(),
  fixedPricePesos: z.number().int().positive().max(2147483647).nullable(),
  includedHours: z.number().int().positive().max(2147483647).nullable(),
  description: text,
  sections: sectionsSchema
    .refine(
      (sections) =>
        sections.every((section) =>
          section.widgets.every((widget) => widget.serviceTerms === undefined),
        ),
      "Package service terms are not allowed on service pages",
    )
    .optional(),
  thumbnailMediaId: z.string().uuid().nullable().optional(),
  eventType: eventTypeSchema,
  category: serviceCategorySchema.nullable().optional(),
  providerType: z.enum(["in_house", "supplier"]).optional(),
  availableQuantity: positiveInt.nullable().optional(),
  availableUnit: z.string().trim().min(1).max(100).nullable().optional(),
  minimumLeadDays: z.number().int().min(0).max(2147483647).optional(),
  pricingMode: z.enum(ACTIVE_SERVICE_PRICING_MODES).optional(),
  basePriceMinor: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
  includedPax: optionalPositiveInt,
  includedMinutes: optionalPositiveInt,
  extraPaxRateMinor: optionalMinor,
  extraHourRateMinor: optionalMinor,
  maximumPax: optionalPositiveInt,
  maximumMinutes: optionalPositiveInt,
  minimumPax: optionalPositiveInt,
  rateUnit: serviceRateUnitSchema.nullable().optional(),
  galleryMediaIds: galleryMediaIdsSchema.optional(),
});

export type ServiceContent = z.infer<typeof contentSchema>;

const validPricing = (value: {
  fixedPricePesos: number | null;
  includedHours: number | null;
}) => (value.fixedPricePesos === null) === (value.includedHours === null);

const validAvailability = (value: {
  availableQuantity?: number | null;
  availableUnit?: string | null;
}) => value.availableQuantity == null || value.availableUnit != null;

export const serviceInputSchema = contentSchema
  .strict()
  .refine(validPricing, {
    message: "Fixed price and included hours must be provided together",
  })
  .refine(validAvailability, {
    message: "An available unit is required when a quantity is set",
  });

export const serviceEditSchema = contentSchema
  .extend({ expectedUpdatedAt: z.string().datetime() })
  .strict()
  .refine(validPricing, {
    message: "Fixed price and included hours must be provided together",
  })
  .refine(validAvailability, {
    message: "An available unit is required when a quantity is set",
  });

export const adminSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  hourlyRatePesos: z.number().int().nullable(),
  fixedPricePesos: z.number().int().nullable(),
  includedHours: z.number().int().nullable(),
  category: serviceCategorySchema.nullable(),
  providerType: z.enum(["in_house", "supplier"]),
  availableQuantity: z.number().int().nullable(),
  availableUnit: z.string().nullable(),
  minimumLeadDays: z.number().int(),
  pricingMode: z.enum(["fixed", "base_excess", "rate"]),
  basePriceMinor: z.number().int(),
  includedPax: z.number().int().nullable(),
  includedMinutes: z.number().int().nullable(),
  extraPaxRateMinor: z.number().int().nullable(),
  extraHourRateMinor: z.number().int().nullable(),
  maximumPax: z.number().int().nullable(),
  maximumMinutes: z.number().int().nullable(),
  minimumPax: z.number().int().nullable(),
  rateUnit: serviceRateUnitSchema.nullable(),
  gallery: z.array(catalogGalleryImageSchema),
  description: z.string(),
  imageUrl: z.string().nullable(),
  sections: sectionsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  publishedAt: z.string(),
  eventType: z.enum(EVENT_TYPES).nullable(),
});

export const publicSchema = adminSchema;
