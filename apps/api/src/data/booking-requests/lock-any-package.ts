import { currentCatalog } from "../catalog/catalog-version.js";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export async function lockAnyPackageData(db: Transaction<DB>, id: string) {
  const locked = await db.selectFrom("packages").select("id")
    .where("id", "=", id).where("deleted_at", "is", null)
    .forUpdate().executeTakeFirst();

  if (!locked) return undefined;

  return db
    .selectFrom(currentCatalog("packages", "packages"))
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}
