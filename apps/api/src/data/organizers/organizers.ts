import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function publishedPackages(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom(currentCatalog("packages", "packages"))
    .where("packages.organizer_id", "=", organizerId)
    .where("packages.package_type", "=", "catalog")
    .where("packages.archived_at", "is", null)
    .where("packages.published_at", "is not", null);
}

export function publishedServices(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom(currentCatalog("services", "services"))
    .where("services.organizer_id", "=", organizerId)
    .where("services.archived_at", "is", null)
    .where("services.published_at", "is not", null);
}

export function publishedShowcases(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("showcase_records")
    .where("showcase_records.organizer_id", "=", organizerId)
    .where("showcase_records.published_at", "is not", null);
}
