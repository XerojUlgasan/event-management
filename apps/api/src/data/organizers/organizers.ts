import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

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
