import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function findPublicPackageBySlugData(db: Kysely<DB>, slug: string) {
  return db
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
    .where("slug", "=", slug)
    .where("archived_at", "is", null)
    .executeTakeFirst();
}
