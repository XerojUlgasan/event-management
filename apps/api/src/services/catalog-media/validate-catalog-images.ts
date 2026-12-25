import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { initialOrganizerId } from "../../constants/organizers.js";
import { hasCatalogMediaReferenceData } from "../../data/catalog-media/has-catalog-media-reference.js";
import { lockCatalogMediaSetData } from "../../data/catalog-media/lock-catalog-media.js";
import { galleryIds } from "../../utils/catalog-gallery.js";

export class InvalidCatalogMedia extends Error {}

// Package and service writes without an organizer use the initial organizer.
export async function validateCatalogImages(
  db: Transaction<DB>,
  actorId: string,
  content: {
    thumbnailMediaId?: string | null;
    galleryMediaIds?: string[];
  },
  current?: {
    organizer_id: string;
    thumbnail_media_id: string | null;
    gallery_media_ids: string[];
  },
  organizerId?: string,
) {
  const thumbnail = content.thumbnailMediaId?.toLowerCase();
  const newThumbnail =
    thumbnail && thumbnail !== current?.thumbnail_media_id
      ? thumbnail
      : undefined;
  const gallery = galleryIds(content.galleryMediaIds) ?? [];
  const previousGallery = current?.gallery_media_ids ?? [];

  const addedGallery = gallery.filter((id) => !previousGallery.includes(id));

  if (!newThumbnail && !addedGallery.length) return;

  // Media this listing already holds can be reused as its cover or gallery.
  const owned = new Set([
    ...previousGallery,
    ...(current?.thumbnail_media_id ? [current.thumbnail_media_id] : []),
  ]);

  // Lock all affected uploads in the same order before the listing is written.
  const assets = await lockCatalogMediaSetData(
    db,
    [...new Set([...(thumbnail ? [thumbnail] : []), ...gallery, ...owned])],
    organizerId ?? current?.organizer_id ?? initialOrganizerId,
  );

  const requested = [
    ...(newThumbnail
      ? [{ id: newThumbnail, message: "Selected thumbnail is unavailable" }]
      : []),
    ...addedGallery.map((id) => ({
      id,
      message: "Selected gallery photo is unavailable",
    })),
  ];

  for (const { id, message } of requested) {
    const asset = assets.get(id);

    if (
      !asset ||
      asset.kind !== "image" ||
      asset.source !== "upload" ||
      (!owned.has(id) &&
        (asset.created_by !== actorId ||
          (await hasCatalogMediaReferenceData(db, id))))
    )
      throw new InvalidCatalogMedia(message);
  }
}
