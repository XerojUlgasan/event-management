import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { z } from "@hono/zod-openapi";
import { EVENT_TYPES } from "@event-management/contracts/catalog-filters";
import {
  ACTIVE_SERVICE_PRICING_MODES,
  serviceCategorySchema,
  serviceRateUnitSchema,
  packageContentsSchema,
  packageAddonsSchema,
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
  description: text,
  thumbnailMediaId: z.string().uuid().nullable().optional(),
  eventType: eventTypeSchema,
  category: serviceCategorySchema.nullable().optional(),
  providerType: z.enum(["in_house", "supplier"]).optional(),
  availableQuantity: positiveInt.nullable().optional(),
  availableUnit: z.string().trim().min(1).max(100).nullable().optional(),
  minimumLeadDays: z.number().int().min(0).max(2147483647).optional(),
  pricingMode: z.enum(ACTIVE_SERVICE_PRICING_MODES),
  basePriceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  includedPax: optionalPositiveInt,
  includedMinutes: optionalPositiveInt,
  extraPaxRateMinor: optionalMinor,
  extraHourRateMinor: optionalMinor,
  rateUnit: serviceRateUnitSchema.nullable().optional(),
  galleryMediaIds: galleryMediaIdsSchema.optional(),
  contents: packageContentsSchema.optional(),
  addons: packageAddonsSchema
    .refine(
      (addons) => addons.every((addon) => addon.unit === "item"),
      "Service add-ons must be items",
    )
    .optional(),
});

export type ServiceContent = z.infer<typeof contentSchema>;

const validAvailability = (value: {
  availableQuantity?: number | null;
  availableUnit?: string | null;
}) => value.availableQuantity == null || value.availableUnit != null;

export const serviceInputSchema = contentSchema
  .strict()
  .refine(validAvailability, {
    message: "An available unit is required when a quantity is set",
  });

export const serviceEditSchema = contentSchema
  .extend({
    expectedUpdatedAt: z.string().datetime(),
    /** The package ids shown in the last "packages affected" response. */
    confirmedPackageIds: z.array(z.string().uuid()).optional(),
  })
  .strict()
  .refine(validAvailability, {
    message: "An available unit is required when a quantity is set",
  });

export const adminSchema = z.object({
  id: z.string().uuid(),
  /** Sent to organizers and admins only. */
  serviceVersionId: z.string().uuid().optional(),
  slug: z.string(),
  name: z.string(),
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
  rateUnit: serviceRateUnitSchema.nullable(),
  gallery: z.array(catalogGalleryImageSchema),
  contents: packageContentsSchema.optional(),
  addons: packageAddonsSchema.optional(),
  description: z.string(),
  imageUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  publishedAt: z.string(),
  eventType: z.enum(EVENT_TYPES).nullable(),
});

export const publicSchema = adminSchema;

export const updateConflictSchema = z.object({
  error: z.string(),
  code: z.literal("PACKAGES_AFFECTED").optional(),
  packages: z
    .array(z.object({ id: z.string().uuid(), name: z.string() }))
    .optional(),
});
