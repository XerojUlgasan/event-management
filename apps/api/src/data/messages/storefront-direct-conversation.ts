import { HTTPException } from "hono/http-exception";
import { activeSubscription } from "../organizers/published-active.js";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

export function insertStorefrontDirectConversation(
  db: Kysely<DB>,
  organizerId: string,
  owner: { customer_id: string },
) {
  return db.insertInto("conversations").values({
    ...owner,
    organizer_id: organizerId,
  });
}

export class InactiveStorefrontError extends HTTPException {
  constructor() {
    super(403, {
      message: "This organizer isn't accepting new inquiries right now.",
    });
  }
}

async function insertActiveStorefrontConversation(
  db: Kysely<DB>,
  customerId: string,
  organizerId: string,
) {
  const subscription = await db
    .selectNoFrom(activeSubscription(sql`${organizerId}`).as("active"))
    .executeTakeFirstOrThrow();

  if (!subscription.active) throw new InactiveStorefrontError();

  const row = await insertStorefrontDirectConversation(db, organizerId, {
    customer_id: customerId,
  })
    .returning("id")
    .executeTakeFirstOrThrow();

  return selectConversationColumnsData(db)
    .where("c.id", "=", row.id)
    .executeTakeFirstOrThrow();
}

export function createStorefrontDirectConversationData(
  db: Kysely<DB>,
  customerId: string,
  organizerId: string,
) {
  return db
    .transaction()
    .execute((trx) =>
      insertActiveStorefrontConversation(trx, customerId, organizerId),
    );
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

    return insertActiveStorefrontConversation(trx, customerId, organizerId);
  });
}
