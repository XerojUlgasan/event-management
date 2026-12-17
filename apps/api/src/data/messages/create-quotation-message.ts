import type { Transaction } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { publishConversationMessageData } from "./publish-conversation-message.js";

// Caller holds the booking lock; lock the conversation during delivery.
export async function createQuotationMessageData(
  trx: Transaction<DB>,
  bookingId: string,
  senderId: string,
  quotationId: string,
) {
  const conversation = await trx
    .selectFrom("conversations as conversation")
    .innerJoin("booking_requests as booking", (join) =>
      join
        .onRef("booking.id", "=", "conversation.booking_request_id")
        .onRef("booking.organizer_id", "=", "conversation.organizer_id")
        .onRef("booking.customer_id", "=", "conversation.customer_id"),
    )
    .innerJoin("event_days as day", "day.booking_request_id", "booking.id")
    .innerJoin("event_days_quotations as quote", "quote.event_day_id", "day.id")
    .select(["conversation.id", "conversation.customer_id"])
    .where("booking.id", "=", bookingId)
    .where("booking.submitted_at", "is not", null)
    .where("quote.id", "=", quotationId)
    .where("quote.status", "=", "sent")
    .where("quote.sent_at", "is not", null)
    .where((eb) =>
      eb.not(organizerAssistantPredicate("conversation.ai_handoff")),
    )
    .forUpdate("conversation")
    .executeTakeFirst();

  if (!conversation) return undefined;

  const existing = await trx
    .selectFrom("messages")
    .select("id")
    .where("quotation_id", "=", quotationId)
    .where("conversation_id", "=", conversation.id)
    .executeTakeFirst();

  if (existing) return conversation.id;

  const message = await trx
    .insertInto("messages")
    .values({
      conversation_id: conversation.id,
      sender_id: senderId,
      sender_role: "admin",
      body: "A quotation is ready for your review.",
      quotation_id: quotationId,
      read_at: null,
    })
    .returning(["id", "created_at"])
    .executeTakeFirstOrThrow();
  await trx
    .updateTable("conversations")
    .set({ updated_at: message.created_at })
    .where("id", "=", conversation.id)
    .execute();

  if (conversation.customer_id)
    await publishConversationMessageData(trx, conversation.id, message.id);

  return conversation.id;
}
