import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function findPublicServiceBySlugData(db: Kysely<DB>, slug: string) {
  return db
    .selectFrom(currentCatalog("services", "services"))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "services.organizer_id")
          .where("organizers.published_at", "is not", null),
      ),
    )
    .selectAll()
    .where("slug", "=", slug)
    .where("archived_at", "is", null)
    .executeTakeFirst();
}
