import { publishedActive } from "../organizers/published-active.js";
import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function findPublicPackageBySlugData(db: Kysely<DB>, slug: string) {
  return db
    .selectFrom(currentCatalog("packages", "packages"))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "packages.organizer_id")
          .where(publishedActive("organizers")),
      ),
    )
    .selectAll()
    .where("package_type", "=", "catalog")
    .where("slug", "=", slug)
    .where("archived_at", "is", null)
    .executeTakeFirst();
}
