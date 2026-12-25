import { z } from "zod";
import { MAX_CATALOG_GALLERY_MEDIA } from "./limits/catalog.js";

export const mediaSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["image", "video"]),
    source: z.literal("upload"),
    url: z.string().max(2048),
    mimeType: z.string().max(100).optional(),
  })
  .strict();

/** Ordered gallery writes. The API deduplicates and checks organizer ownership. */
export const galleryMediaIdsSchema = z
  .array(z.string().uuid())
  .max(MAX_CATALOG_GALLERY_MEDIA);

export const catalogGalleryImageSchema = z.object({
  id: z.string().uuid(),
  url: z.string(),
});

export type CatalogGalleryImage = z.infer<typeof catalogGalleryImageSchema>;
