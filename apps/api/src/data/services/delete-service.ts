import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export const deleteServiceData = (db: Transaction<DB>, id: string) =>
  db.updateTable("services").set({ deleted_at: new Date() }).where("id", "=", id).execute();
