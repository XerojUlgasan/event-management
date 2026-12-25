import { z } from "zod";
import { MAX_CATALOG_GALLERY_MEDIA } from "./limits/catalog.js";

export const sampleCatalogPhotoPaths: readonly string[] = [
  "/images/wedding.jpg",
  "/images/dinner.jpg",
  "/images/dessert.jpg",
  "/images/hero.jpg",
  "/images/catalog-greenery.jpg",
  "/images/catalog-birthday.jpg",
  "/images/catalog-conference.jpg",
  "/images/catalog-dj.jpg",
  "/images/catalog-coastal.jpg",
  "/images/catalog-ballroom.jpg",
];

const sampleImages = new Set(sampleCatalogPhotoPaths);

export function createMediaSchema(allowMissingUploadId: boolean) {
  return z
    .object({
      id: z.string().uuid().optional(),
      kind: z.enum(["image", "video"]),
      source: z.enum(["upload", "sample"]),
      url: z.string().max(2048),
      mimeType: z.string().max(100).optional(),
    })
    .strict()
    .superRefine((media, ctx) => {
      if (media.source === "upload" && !media.id && !allowMissingUploadId)
        ctx.addIssue({
          code: "custom",
          message: "Choose an uploaded file",
          path: ["id"],
        });

      if (
        media.source === "sample" &&
        (media.kind !== "image" || !sampleImages.has(media.url))
      )
        ctx.addIssue({
          code: "custom",
          message: "Unknown sample photo",
          path: ["url"],
        });
    });
}

export const mediaSchema = createMediaSchema(false);

/** Ordered gallery writes. The API deduplicates and checks organizer ownership. */
export const galleryMediaIdsSchema = z
  .array(z.string().uuid())
  .max(MAX_CATALOG_GALLERY_MEDIA);

export const catalogGalleryImageSchema = z.object({
  id: z.string().uuid(),
  url: z.string(),
});

export type CatalogGalleryImage = z.infer<typeof catalogGalleryImageSchema>;
