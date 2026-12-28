import { publishedActive } from "../organizers/published-active.js";
import { currentCatalog } from "../catalog/catalog-version.js";
import type { Database } from "../catalog/catalog-types.js";

export function listPublicPackagesData(db: Database, id: string) {
  let query = db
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
    .where("archived_at", "is", null);

  query = query.where("id", "=", id);

  return query.orderBy("published_at", "desc").orderBy("id", "desc").execute();
}
