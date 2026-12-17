import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

import { createConversationData } from "./create-conversation.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

type Database = Kysely<DB>;

export async function ensureConversationData(db: Database, customerId: string) {
  return db.transaction().execute(async (trx) => {
    const key = `salikha:${customerId}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(
      trx,
    );

    const existing = await selectConversationColumnsData(trx)
      .where("c.customer_id", "=", customerId)
      .where("c.organizer_id", "is", null)
      .orderBy("c.created_at", "desc")
      .orderBy("c.id", "desc")
      .executeTakeFirst();

    return existing ?? createConversationData(trx, customerId);
  });
}
