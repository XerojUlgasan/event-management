import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { subscriptionExpired } from "../organizer-subscriptions/subscription-expiry.js";

export const storefrontClosedMessage =
  "This organizer isn't accepting new messages right now.";

export class StorefrontClosedError extends Error {
  constructor() {
    super(storefrontClosedMessage);
  }
}

export function startedConversation(alias = "c") {
  return sql<boolean>`(
    exists (select 1 from messages started_message
      where started_message.conversation_id = ${sql.ref(`${alias}.id`)}
        and started_message.sender_role = 'customer')
    or exists (select 1 from booking_requests started_booking
      where started_booking.id = ${sql.ref(`${alias}.booking_request_id`)}
        and started_booking.submitted_at is not null)
  )`;
}

export async function assertStorefrontConversationOpen(
  db: Kysely<DB>,
  id: string,
) {
  const closed = await db
    .selectFrom("conversations as c")
    .select("c.id")
    .where("c.id", "=", id)
    .where("c.organizer_id", "is not", null)
    .where(subscriptionExpired("c.organizer_id"))
    .where(sql<boolean>`not ${startedConversation("c")}`)
    .executeTakeFirst();

  if (closed) throw new StorefrontClosedError();
}

export async function findExpiredPublishedOrganizer(
  db: Kysely<DB>,
  slug: string,
) {
  return db
    .selectFrom("organizers as o")
    .select("o.id")
    .where("o.slug", "=", slug)
    .where("o.published_at", "is not", null)
    .where(subscriptionExpired("o.id"))
    .executeTakeFirst();
}
