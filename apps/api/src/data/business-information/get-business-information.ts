import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

const SINGLETON_ID = 1;

export async function getBusinessInformationData(db: Kysely<DB>) {
  return db
    .selectFrom("business_information")
    .select(["information", "updated_at"])
    .where(
      "organizer_id",
      "=",
      sql<string>`current_setting('clemora.organizer_id')::uuid`,
    )
    .where("id", "=", SINGLETON_ID)
    .executeTakeFirst();
}
