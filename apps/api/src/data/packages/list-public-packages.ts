import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
import type { Database } from "../catalog/catalog-types.js";

export function listPublicPackagesData(db: Database, id: string) {
  let query = db
    .selectFrom("packages")
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "packages.organizer_id")
          .where(publiclyVisibleOrganizer("organizers")),
      ),
    )
    .selectAll()
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null);

  query = query.where("id", "=", id);

  return query.orderBy("published_at", "desc").orderBy("id", "desc").execute();
}
