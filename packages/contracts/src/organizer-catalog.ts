import { z } from "zod";
import { EVENT_TYPES } from "./catalog-filters.js";
import { showcaseLinksSchema } from "./showcase.js";
import {
  houseRulesSchema,
  packageAddonsSchema,
  packageContentsSchema,
  packageServiceCardSchema,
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

export const venuePinSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export type VenuePin = z.infer<typeof venuePinSchema>;

export const venueLocationSchema = z.object({
  address: z.string().trim().min(1),
  pin: venuePinSchema.nullable(),
});

export type VenueLocation = z.infer<typeof venueLocationSchema>;

const venueAddressSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_CATALOG_TEXT_LENGTH);

export const venueLookupInputSchema = z.strictObject({
  address: venueAddressSchema,
});

export const venueLookupResultSchema = z.object({
  pin: venuePinSchema.nullable(),
});

export type VenueLookupResult = z.infer<typeof venueLookupResultSchema>;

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
  eventType: z.enum(EVENT_TYPES).nullable().optional(),
  contents: packageContentsSchema.optional(),
  listingLinks: showcaseLinksSchema.optional(),
  showcasePhotos: z.array(z.string()).optional(),
  /** Package and venue price. Services use `pricing`. */
  pricePesos: z.number().int().nullable(),
  includedServiceIds: z.array(z.guid()).optional(),
  packageServices: z.array(packageServiceCardSchema).optional(),
  /** Organizer listing only: the version a new package inclusion pins. */
  serviceVersionId: z.guid().optional(),
  durationMinutes: z.number().int().positive().nullable().optional(),
  packageAddons: packageAddonsSchema.optional(),
  serviceAddons: packageAddonsSchema.optional(),
  packageVenueIds: z.array(z.guid()).optional(),
  packageVenueId: z.guid().nullable().optional(),
  includedMinutes: z.number().int().positive().nullable().optional(),
  overtimeRateMinor: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .nullable()
    .optional(),
  pricingMode: z.enum(["fixed", "base_excess", "rate"]).nullable().optional(),
  rateUnit: serviceRateUnitSchema.nullable().optional(),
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
  locationPin: venuePinSchema.nullable().optional(),
  includedMinutes: z.number().int().positive().nullable(),
  overtimeRateMinor: structuredMinor,
  setupMinutes: z.number().int().min(0).nullable(),
  cleanupMinutes: z.number().int().min(0).nullable(),
  houseRules: houseRulesSchema,
});

/** Service structured fields on public storefront listing details. */
export const serviceDetailsSchema = z.object({
  contents: packageContentsSchema.optional(),
  addons: packageAddonsSchema.optional(),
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
  venues: z
    .array(
      z.object({
        id: z.guid(),
        name: z.string(),
        slug: z.string(),
        maxGuests: z.number().int().positive(),
        location: z.string().nullable(),
        imageUrl: z.string().nullable(),
        fixedPricePesos: z.number().int().nullable(),
      }),
    )
    .optional(),
  venue: z
    .object({
      id: z.guid(),
      name: z.string(),
      slug: z.string(),
      location: z.string().nullable(),
      locationPin: venuePinSchema.nullable().optional(),
      imageUrl: z.string().nullable(),
      fixedPricePesos: z.number().int().nullable(),
    })
    .nullable(),
});

export const organizerCatalogDetailSchema = organizerCatalogItemSchema.extend({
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
    location: venueAddressSchema.nullable(),
    locationPin: venuePinSchema.nullable().optional(),
    locationConfirmed: z.literal(true).optional(),
    maxGuests: z.number().int().positive().max(2147483647),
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
  })
  .strict();

export const venueUpdateSchema = venueInputSchema.extend({
  expectedUpdatedAt: z.iso.datetime(),
});

/**
 * How many events a venue can host at once, separate from its guest capacity.
 * Null means no limit is set, so none is enforced.
 */
export const venueEventLimitSchema = z.strictObject({
  maxSimultaneousEvents: z.number().int().positive().max(2147483647).nullable(),
});

export type VenueEventLimit = z.infer<typeof venueEventLimitSchema>;

export const adminVenueSchema = z.object({
  ...listingFields,
  locationPin: venuePinSchema.nullable().optional(),
  fixedPricePesos: z.number().int().nullable(),
  includedMinutes: z.number().int().nullable().optional(),
  overtimeRateMinor: z.number().int().nullable().optional(),
  setupMinutes: z.number().int().nullable().optional(),
  cleanupMinutes: z.number().int().nullable().optional(),
  houseRules: houseRulesSchema.optional(),
  gallery: z.array(catalogGalleryImageSchema).optional(),
  updatedAt: z.string(),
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
