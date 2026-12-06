import { sql, type Kysely } from "kysely";
import {
  organizerAssistantPredicate,
  organizerAssistantVisibility,
} from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

export function insertOrganizerAssistantConversation(
  db: Kysely<DB>,
  organizerId: string,
  owner: { customer_id: string } | { guest_identity_id: string },
) {
  const values = {
    ...owner,
    organizer_id: organizerId,
    ai_handoff: organizerAssistantVisibility,
  };

  return db.insertInto("conversations").values(values);
}

export function ensureOrganizerAssistantConversationData(
  db: Kysely<DB>,
  customerId: string,
  organizerId: string,
) {
  return db.transaction().execute(async (trx) => {
    const key = `organizer-assistant:${organizerId}:${customerId}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(
      trx,
    );

    const existing = await selectConversationColumnsData(trx)
      .where("c.customer_id", "=", customerId)
      .where("c.organizer_id", "=", organizerId)
      .where(organizerAssistantPredicate("c.ai_handoff"))
      .where("br.id", "is", null)
      .orderBy("c.updated_at", "desc")
      .orderBy("c.id", "desc")
      .executeTakeFirst();

    if (existing) return existing;

    const created = await insertOrganizerAssistantConversation(
      trx,
      organizerId,
      {
        customer_id: customerId,
      },
    )
      .returning("id")
      .executeTakeFirstOrThrow();

    return selectConversationColumnsData(trx)
      .where("c.id", "=", created.id)
      .executeTakeFirstOrThrow();
  });
}
