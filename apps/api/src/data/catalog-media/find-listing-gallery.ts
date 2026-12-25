import type { Database } from "../catalog-canvas/catalog-canvas-types.js";

export const findListingGalleryData = (
  db: Database,
  organizerId: string,
  ids: string[],
) =>
  db
    .selectFrom("media_assets")
    .select(["id", "mime_type"])
    .where("organizer_id", "=", organizerId)
    .where("id", "in", ids)
    .execute();
