import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";

export async function deleteVenueService(
  db: Kysely<DB>,
  organizerId: string,
  id: string,
) {
  try {
    const row = await db
      .updateTable("venues")
      .set({ deleted_at: new Date() })
      .where("id", "=", id)
      .where("organizer_id", "=", organizerId)
      .where("deleted_at", "is", null)
      .returning(["thumbnail_media_id", "gallery_media_ids"])
      .executeTakeFirst();

    if (!row) return serviceError("Venue not found.", 404);

    await cleanupCatalogMediaService(db, [
      ...(row.thumbnail_media_id ? [row.thumbnail_media_id] : []),
      ...row.gallery_media_ids,
    ]);

    return null;
  } catch (cause) {
    if ((cause as { code?: string }).code === "23503")
      return serviceError("Referenced venues cannot be deleted.", 409);

    throw cause;
  }
}
