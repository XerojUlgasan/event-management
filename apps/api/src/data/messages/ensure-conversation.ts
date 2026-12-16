import type { Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";

import { selectConversationColumnsData } from "./select-conversation-columns.js";

type Database = Kysely<DB>;

export async function ensureConversationData(db: Database, customerId: string) {
  const existing = await selectConversationColumnsData(db)
    .where("c.customer_id", "=", customerId)
    .where("c.kind", "=", "legacy")
    .where((eb) => eb.not(organizerAssistantPredicate("c.ai_handoff")))
    .where("br.id", "is", null)
    .orderBy("c.created_at", "desc")
    .limit(1)
    .executeTakeFirst();

  if (existing) return existing;

  await db
    .insertInto("conversations")
    .values({ customer_id: customerId })
    .execute();

  return selectConversationColumnsData(db)
    .where("c.customer_id", "=", customerId)
    .where("c.kind", "=", "legacy")
    .where((eb) => eb.not(organizerAssistantPredicate("c.ai_handoff")))
    .where("br.id", "is", null)
    .orderBy("c.created_at", "desc")
    .executeTakeFirstOrThrow();
}
