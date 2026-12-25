import { z } from "zod";
import { sectionsSchema } from "./catalog-canvas.js";
import {
  houseRulesSchema,
  packageAddonsSchema,
  serviceCategorySchema,
  servicePricingTermsSchema,
  serviceRateUnitSchema,
} from "./catalog-service-terms.js";
import {
  catalogGalleryImageSchema,
  galleryMediaIdsSchema,
} from "./catalog-media.js";
import { MAX_CATALOG_TEXT_LENGTH } from "./limits/catalog.js";

export const catalogCollections = {
  packages: "Packages",
  services: "Services",
  venues: "Venues",
  showcases: "Showcases",
} as const;

export const catalogCollectionSchema = z.enum([
  "packages",
  "services",
  "venues",
  "showcases",
]);

export type OrganizerCatalogCollection = z.infer<
  typeof catalogCollectionSchema
>;

const listingFields = {
  id: z.guid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  imageUrl: z.string().nullable(),
  publishedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  location: z.string().nullable(),
  maxGuests: z.number().int().nullable(),
};

export const organizerCatalogItemSchema = z.object({
  ...listingFields,
  collection: catalogCollectionSchema,
  pricePesos: z.number().int().nullable(),
  hourlyRatePesos: z.number().int().nullable(),
  includedHours: z.number().int().nullable(),
  includedServiceIds: z.array(z.guid()).optional(),
  pricingMode: z.enum(["fixed", "base_excess", "rate"]).nullable().optional(),
  rateUnit: serviceRateUnitSchema.nullable().optional(),
  minimumPax: z.number().int().positive().nullable().optional(),
  maximumPax: z.number().int().positive().nullable().optional(),
  maximumMinutes: z.number().int().positive().nullable().optional(),
  pricing: servicePricingTermsSchema.optional(),
});

const structuredMinor = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .nullable();

const optionalStructuredInt = z
  .number()
  .int()
  .positive()
  .max(2147483647)
  .nullable();

/** Venue timing/rules payload on public storefront listing details. */
export const venueDetailsSchema = z.object({
  includedMinutes: z.number().int().positive().nullable(),
  overtimeRateMinor: structuredMinor,
  setupMinutes: z.number().int().min(0).nullable(),
  cleanupMinutes: z.number().int().min(0).nullable(),
  houseRules: houseRulesSchema,
});

/** Service structured fields on public storefront listing details. */
export const serviceDetailsSchema = z.object({
  category: serviceCategorySchema.nullable(),
  providerType: z.enum(["in_house", "supplier"]),
  availableQuantity: optionalStructuredInt,
  availableUnit: z.string().nullable(),
  minimumLeadDays: z.number().int().min(0),
  pricingMode: z.enum(["fixed", "base_excess", "rate"]),
  basePriceMinor: z.number().int().min(0),
  includedPax: optionalStructuredInt,
  includedMinutes: optionalStructuredInt,
  extraPaxRateMinor: structuredMinor,
  extraHourRateMinor: structuredMinor,
  maximumPax: optionalStructuredInt,
  maximumMinutes: optionalStructuredInt,
  minimumPax: optionalStructuredInt,
  rateUnit: serviceRateUnitSchema.nullable(),
});

export const packageDetailsSchema = z.object({
  durationMinutes: z.number().int().positive().nullable(),
  defaultDownPaymentMinor: structuredMinor,
  venueIsOptional: z.boolean(),
  addons: packageAddonsSchema,
  inclusions: z.array(
    z.discriminatedUnion("type", [
      z.object({
        type: z.literal("service"),
        serviceId: z.guid(),
        name: z.string().nullable(),
        slug: z.string().nullable(),
        imageUrl: z.string().nullable(),
        pax: z.number().int().positive().optional(),
        minutes: z.number().int().positive().optional(),
      }),
      z.object({
        type: z.literal("item"),
        name: z.string(),
        quantity: z.number(),
        unit: z.enum(["pax", "hour", "item", "team", "event"]),
      }),
      z.object({ type: z.literal("note"), text: z.string() }),
    ]),
  ),
  venue: z
    .object({
      id: z.guid(),
      name: z.string(),
      slug: z.string(),
      location: z.string().nullable(),
      imageUrl: z.string().nullable(),
      fixedPricePesos: z.number().int().nullable(),
    })
    .nullable(),
});

export const organizerCatalogDetailSchema = organizerCatalogItemSchema.extend({
  sections: sectionsSchema,
  gallery: z.array(
    z.object({
      id: z.guid(),
      url: z.string(),
      kind: z.enum(["image", "video"]),
      mimeType: z.string(),
    }),
  ),
  venueDetails: venueDetailsSchema.optional(),
  serviceDetails: serviceDetailsSchema.optional(),
  packageDetails: packageDetailsSchema.optional(),
});

export const organizerCatalogSchema = z.object({
  organizer: z.object({
    id: z.guid(),
    slug: z.string(),
    name: z.string(),
    profile: z
      .object({
        tagline: z.string(),
        introduction: z.string(),
        description: z.string(),
        location: z.string(),
      })
      .optional(),
  }),
  items: z.array(organizerCatalogItemSchema),
});

const minorAmount = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .nullable();

const positiveMinutes = z.number().int().positive().max(2147483647).nullable();

const nonNegativeMinutes = z.number().int().min(0).max(2147483647).nullable();

export const venueInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_CATALOG_TEXT_LENGTH),
    description: z.string().trim().min(1).max(MAX_CATALOG_TEXT_LENGTH),
    location: z.string().trim().min(1).max(MAX_CATALOG_TEXT_LENGTH).nullable(),
    maxGuests: z.number().int().positive().max(2147483647).nullable(),
    fixedPricePesos: z
      .number()
      .int()
      .positive()
      .max(2147483647)
      .nullable()
      .optional(),
    includedMinutes: positiveMinutes.optional(),
    overtimeRateMinor: minorAmount.optional(),
    setupMinutes: nonNegativeMinutes.optional(),
    cleanupMinutes: nonNegativeMinutes.optional(),
    houseRules: houseRulesSchema.optional(),
    published: z.boolean(),
    thumbnailMediaId: z.string().uuid().nullable().optional(),
    galleryMediaIds: galleryMediaIdsSchema.optional(),
    sections: sectionsSchema,
  })
  .strict()
  .superRefine((venue, ctx) => {
    const widgets = venue.sections.flatMap((section) => section.widgets);

    if (
      widgets.some(
        (widget) =>
          widget.type === "package" ||
          widget.type === "service" ||
          widget.media?.source === "sample",
      )
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "Use uploaded media and Markdown on venue pages.",
      });
    }
  });

export const venueUpdateSchema = venueInputSchema.safeExtend({
  expectedUpdatedAt: z.iso.datetime(),
});

export const adminVenueSchema = z.object({
  ...listingFields,
  fixedPricePesos: z.number().int().nullable(),
  includedMinutes: z.number().int().nullable().optional(),
  overtimeRateMinor: z.number().int().nullable().optional(),
  setupMinutes: z.number().int().nullable().optional(),
  cleanupMinutes: z.number().int().nullable().optional(),
  houseRules: houseRulesSchema.optional(),
  gallery: z.array(catalogGalleryImageSchema).optional(),
  updatedAt: z.string(),
  sections: sectionsSchema,
});

export type OrganizerCatalogItem = z.infer<typeof organizerCatalogItemSchema>;

export type OrganizerCatalogDetail = z.infer<
  typeof organizerCatalogDetailSchema
>;

export type OrganizerCatalog = z.infer<typeof organizerCatalogSchema>;

export type VenueDetails = z.infer<typeof venueDetailsSchema>;

export type ServiceDetails = z.infer<typeof serviceDetailsSchema>;

export type PackageDetailsPayload = z.infer<typeof packageDetailsSchema>;

export type VenueInput = z.infer<typeof venueInputSchema>;

export type AdminVenue = z.infer<typeof adminVenueSchema>;
