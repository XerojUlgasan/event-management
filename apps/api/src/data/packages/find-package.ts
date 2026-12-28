import { currentCatalog } from "../catalog/catalog-version.js";
import { type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export function findPackageData(
  db: Database,
  id: string,
  organizerId?: string,
) {
  return db
    .selectFrom(currentCatalog("packages", "packages"))
    .selectAll()
    .where("package_type", "=", "catalog")
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .executeTakeFirst();
}
