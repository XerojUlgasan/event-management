export { mediaSchema } from "@event-management/contracts/catalog-media";
import { z } from "@hono/zod-openapi";
import { venuePinSchema } from "@event-management/contracts/organizer-catalog";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { EVENT_TYPES } from "@event-management/contracts/catalog-filters";

const eventTypeSchema = z.enum(EVENT_TYPES).nullable().optional();

import {
  packageAddonsInputSchema,
  packageAddonsSchema,
  packageContentsSchema,
  packageServiceInputSchema,
  packageServiceCardSchema,
  packageServiceVersionSchema,
} from "@event-management/contracts/catalog-service-terms";

import {
  catalogGalleryImageSchema,
  galleryMediaIdsSchema,
} from "@event-management/contracts/catalog-media";

const text = z.string().trim().max(MAX_CATALOG_TEXT_LENGTH);

export const priceSchema = z.object({
  kind: z.literal("fixed"),
  currency: z.literal("PHP"),
  amountMinor: z.number().int().positive().max(2147483647),
});

const packagePriceSchema = priceSchema.refine(
  (price) => price.amountMinor % 100 === 0,
  "Package price must be a whole peso amount",
);

export const contentSchema = z
  .object({
    name: text.min(1),
    description: text.optional(),
    maxGuests: z.number().int().positive().max(2147483647),
    price: packagePriceSchema,
    thumbnailMediaId: z.string().uuid().nullable().optional(),
    eventType: eventTypeSchema,
    durationMinutes: z
      .number()
      .int()
      .positive()
      .max(2147483647)
      .nullable()
      .optional(),
    defaultDownPaymentMinor: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .optional(),
    venueId: z.string().uuid().nullable().optional(),
    venueIds: z
      .array(z.string().uuid())
      .max(100)
      .refine(
        (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
        "Venues must be unique",
      )
      .optional(),
    venueIsOptional: z.boolean().optional(),
    contents: packageContentsSchema.optional(),
    services: z
      .array(packageServiceInputSchema)
      .max(100)
      .refine(
        (rows) =>
          new Set(rows.map((row) => row.serviceId.toLowerCase())).size ===
          rows.length,
        "Services must be unique",
      )
      .optional(),
    galleryMediaIds: galleryMediaIdsSchema.optional(),
    addons: packageAddonsInputSchema.optional(),
  })
  .strict();

export type Content = z.infer<typeof contentSchema>;

// imageUrl contains only the dedicated thumbnail; null uses the UI default.
export const publicSchema = z.object({
  name: z.string(),
  maxGuests: z.number(),
  price: priceSchema,
  id: z.string().uuid(),
  slug: z.string(),
  description: z.string(),
  imageUrl: z.string().nullable(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  publishedAt: z.string().nullable(),
  packageType: z.enum(["catalog", "custom"]),
  customForBookingRequestId: z.string().uuid().nullable(),
  eventType: z.enum(EVENT_TYPES).nullable(),
  durationMinutes: z.number().int().nullable(),
  defaultDownPaymentMinor: z.number().int().nullable(),
  venueId: z.string().uuid().nullable(),
  venueIds: z.array(z.string().uuid()).optional(),
  venueIsOptional: z.boolean(),
  contents: packageContentsSchema,
  // Version fields are sent to organizers and admins only.
  services: z.array(
    packageServiceCardSchema.extend({
      ...packageServiceVersionSchema.partial().shape,
      // Private package history snapshots are read with this schema and omit it.
      standalone: packageServiceCardSchema.shape.standalone.optional(),
    }),
  ),
  gallery: z.array(catalogGalleryImageSchema),
  addons: packageAddonsSchema,
  details: z
    .object({
      inclusions: z.array(
        z.discriminatedUnion("type", [
          z.object({
            type: z.literal("service"),
            serviceId: z.string().uuid(),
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
            id: z.string().uuid(),
            name: z.string(),
            slug: z.string(),
            location: z.string().nullable(),
            imageUrl: z.string().nullable(),
            fixedPricePesos: z.number().int().nullable(),
            maxGuests: z.number().int().nullable(),
          }),
        )
        .optional(),
      venue: z
        .object({
          id: z.string().uuid(),
          name: z.string(),
          slug: z.string(),
          location: z.string().nullable(),
          locationPin: venuePinSchema.nullable().optional(),
          imageUrl: z.string().nullable(),
          fixedPricePesos: z.number().int().nullable(),
          maxGuests: z.number().int().nullable().optional(),
        })
        .nullable(),
    })
    .optional(),
});

export const adminSchema = publicSchema;

export const errorSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.string()).optional(),
});
