import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

const SINGLETON_ID = 1;

export async function lockBusinessInformationData(db: Transaction<DB>) {
  return db
    .selectFrom("business_information")
    .selectAll()
    .where(
      "organizer_id",
      "=",
      sql<string>`current_setting('clemora.organizer_id')::uuid`,
    )
    .where("id", "=", SINGLETON_ID)
    .forUpdate()
    .executeTakeFirst();
}
