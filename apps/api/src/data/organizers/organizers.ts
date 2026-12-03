import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function publicOrganizers(db: Kysely<DB>) {
  return db
    .selectFrom("organizers as o")
    .leftJoin("business_information as b", (join) =>
      join.onRef("b.organizer_id", "=", "o.id").on("b.id", "=", 1),
    )
    .select(["o.id", "o.slug", "o.name", "b.information"]);
}

export function organizerWorkspaces(db: Kysely<DB>, userId: string) {
  return db
    .selectFrom("organizer_memberships as m")
    .innerJoin("organizers as o", "o.id", "m.organizer_id")
    .where("m.user_id", "=", userId)
    .where("m.role", "=", "admin")
    .select(["o.id", "o.slug", "o.name"]);
}

export function publishedPackages(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("packages")
    .where("organizer_id", "=", organizerId)
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null)
    .where("published_at", "is not", null);
}

export function publishedServices(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("services")
    .where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null)
    .where("published_at", "is not", null);
}

export function publishedShowcases(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("showcase_records")
    .where("organizer_id", "=", organizerId)
    .where("published_at", "is not", null);
}
