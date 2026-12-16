import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

export function insertStorefrontDirectConversation(
  db: Kysely<DB>,
  organizerId: string,
  owner: { customer_id: string } | { guest_identity_id: string },
) {
  return db.insertInto("conversations").values({
    ...owner,
    kind: "storefront_direct",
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
      .where("c.customer_id", "=", customerId)
      .where("c.organizer_id", "=", organizerId)
      .where("c.kind", "=", "storefront_direct")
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
      .executeTakeFirst();

    if (existing) return existing;

    return createStorefrontDirectConversationData(trx, customerId, organizerId);
  });
}
