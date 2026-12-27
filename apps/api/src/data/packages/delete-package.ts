import { type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export function deletePackageData(db: Transaction<DB>, id: string) {
  return db.updateTable("packages").set({ deleted_at: new Date() }).where("id", "=", id).execute();
}
