import { z } from "zod";
import { sectionsSchema } from "./catalog-canvas.js";
import {
  houseRulesSchema,
  servicePricingTermsSchema,
} from "./catalog-service-terms.js";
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
  maximumPax: z.number().int().positive().nullable().optional(),
  maximumMinutes: z.number().int().positive().nullable().optional(),
  pricing: servicePricingTermsSchema.optional(),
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
  updatedAt: z.string(),
  sections: sectionsSchema,
});

export type OrganizerCatalogItem = z.infer<typeof organizerCatalogItemSchema>;

export type OrganizerCatalogDetail = z.infer<
  typeof organizerCatalogDetailSchema
>;

export type OrganizerCatalog = z.infer<typeof organizerCatalogSchema>;

export type VenueInput = z.infer<typeof venueInputSchema>;

export type AdminVenue = z.infer<typeof adminVenueSchema>;
