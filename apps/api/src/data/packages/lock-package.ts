import { currentCatalog } from "../catalog/catalog-version.js";
import { type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export async function lockPackageData(
  db: Transaction<DB>,
  id: string,
  organizerId?: string,
) {
  const locked = await db.selectFrom("packages").select("id")
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) => query.where("organizer_id", "=", organizerId!))
    .where("package_type", "=", "catalog")
    .where("deleted_at", "is", null)
    .forUpdate().executeTakeFirst();

  if (!locked) return undefined;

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
