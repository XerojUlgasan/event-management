import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function findPublicServiceBySlugData(db: Kysely<DB>, slug: string) {
  return db
    .selectFrom("services")
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "services.organizer_id")
          .where(publiclyVisibleOrganizer("organizers")),
      ),
    )
    .selectAll()
    .where("slug", "=", slug)
    .where("archived_at", "is", null)
    .executeTakeFirst();
}
