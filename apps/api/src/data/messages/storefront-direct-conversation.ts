import { sql, type Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

export function insertStorefrontDirectConversation(
  db: Kysely<DB>,
  organizerId: string,
  owner: { customer_id: string } | { guest_identity_id: string },
) {
  return db.insertInto("conversations").values({
    ...owner,
    organizer_id: organizerId,
  });
}

export async function createStorefrontDirectConversationData(
  db: Kysely<DB>,
  customerId: string,
  organizerId: string,
) {
  const row = await insertStorefrontDirectConversation(db, organizerId, {
    customer_id: customerId,
  })
    .returning("id")
    .executeTakeFirstOrThrow();

  return selectConversationColumnsData(db)
    .where("c.id", "=", row.id)
    .executeTakeFirstOrThrow();
}

function preferredStorefrontDirectConversation(
  db: Kysely<DB>,
  customerId: string,
) {
  return db
    .selectFrom("conversations as c")
    .select("c.id")
    .where("c.customer_id", "=", customerId)
    .where("c.booking_request_id", "is", null)
    .where((eb) => eb.not(organizerAssistantPredicate("c.ai_handoff")))
    .orderBy(
      (eb) =>
        eb.exists(
          eb
            .selectFrom("messages")
            .select("messages.id")
            .whereRef("messages.conversation_id", "=", "c.id")
            .where("messages.sender_role", "=", "customer"),
        ),
      "desc",
    )
    .orderBy("c.updated_at", "desc")
    .orderBy("c.id", "desc")
    .limit(1);
}

export function findPreferredStorefrontDirectConversationData(
  db: Kysely<DB>,
  customerId: string,
  organizerSlug: string,
) {
  return preferredStorefrontDirectConversation(db, customerId)
    .innerJoin("organizers as o", "o.id", "c.organizer_id")
    .where("o.slug", "=", organizerSlug)
    .executeTakeFirst();
}

export function ensureStorefrontDirectConversationData(
  db: Kysely<DB>,
  customerId: string,
  organizerId: string,
) {
  return db.transaction().execute(async (trx) => {
    const key = `storefront-direct:${organizerId}:${customerId}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(
      trx,
    );

    const existing = await selectConversationColumnsData(trx)
      .where(
        "c.id",
        "=",
        preferredStorefrontDirectConversation(trx, customerId).where(
          "c.organizer_id",
          "=",
          organizerId,
        ),
      )
      .executeTakeFirst();

    if (existing) return existing;

    return createStorefrontDirectConversationData(trx, customerId, organizerId);
  });
}
