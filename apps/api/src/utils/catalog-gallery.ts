import type { CatalogGalleryImage } from "@event-management/contracts/catalog-media";

/** Lowercases and deduplicates requested gallery IDs, keeping their order. */
export const galleryIds = (ids: readonly string[] | undefined) =>
  ids && [...new Set(ids.map((id) => id.toLowerCase()))];

export const galleryDto = (ids: readonly string[]): CatalogGalleryImage[] =>
  ids.map((id) => ({ id, url: `/v1/catalog-media/${id}` }));
