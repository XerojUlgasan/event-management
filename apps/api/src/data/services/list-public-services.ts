import { publishedActive } from "../organizers/published-active.js";
import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function listPublicServicesData(db: Kysely<DB>, id: string) {
  let q = db
    .selectFrom(currentCatalog("services", "services"))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "services.organizer_id")
          .where(publishedActive("organizers")),
      ),
    )
    .selectAll()
    .where("archived_at", "is", null);

  q = q.where("id", "=", id);
  q = q.orderBy("published_at", "desc").orderBy("id", "desc");

  return q.execute();
}
