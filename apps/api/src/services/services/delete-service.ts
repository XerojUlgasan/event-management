import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { deleteServiceData } from "../../data/services/delete-service.js";
import { lockServiceData } from "../../data/services/lock-service.js";
import { error } from "../packages/package-rules.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { hasCatalogListingReferenceData } from "../../data/catalog/has-catalog-listing-reference.js";

export async function deleteServiceService(db: Kysely<DB>, id: string, organizerId?: string) {
  let media: string[] = [];

  try {
    const outcome = await db.transaction().execute(async (trx) => {
      const row = await lockServiceData(trx, id, organizerId);

      if (!row) return error("Service not found", 404);

      if (
        await hasCatalogListingReferenceData(trx, {
          kind: "service",
          id: row.id,
        })
      )
        return error("Referenced services cannot be deleted", 409);

      if (row.thumbnail_media_id) media.push(row.thumbnail_media_id);

      media.push(...row.gallery_media_ids);

      await deleteServiceData(trx, id);

      return null;
    });

    if (!outcome) {
      await cleanupCatalogMediaService(db, media);
    }

    return outcome;
  } catch (cause) {
    if ((cause as { code?: string }).code === "23503")
      return error("Referenced services cannot be deleted", 409);

    throw cause;
  }
}
