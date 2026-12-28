import { currentCatalog } from "./catalog-version.js";
import type { Database } from "./catalog-types.js";

export const listServiceReferencesData = (
  db: Database,
  ids: string[],
  organizerId: string,
) =>
  ids.length
    ? db
        .selectFrom(currentCatalog("services", "services"))
        .select(["id", "slug", "name", "description", "thumbnail_media_id"])
        .where("id", "in", ids)
        .where("archived_at", "is", null)
        .where("organizer_id", "=", organizerId)
        .where("published_at", "is not", null)
        .execute()
    : Promise.resolve([]);
