import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { publishConversationMessageData } from "./publish-conversation-message.js";

// Caller holds the submitted booking lock. Missing delivery aborts the action.
export async function postInquiryMilestone(
  trx: Transaction<DB>,
  action: {
    organizerId: string;
    bookingId: string;
    actorId: string;
    kind: string;
    body: string;
  },
) {
  const thread = await trx
    .selectFrom("conversations")
    .select("id")
    .where("organizer_id", "=", action.organizerId)
    .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
    .where("booking_request_id", "=", action.bookingId)
    .forUpdate()
    .executeTakeFirstOrThrow();

  const message = await trx
    .insertInto("messages")
    .values({
      conversation_id: thread.id,
      sender_role: "admin",
      sender_id: action.actorId,
      body: action.body,
      inquiry_milestone: action.kind,
      created_at: sql`clock_timestamp()`,
    })
    .returning(["id", "created_at"])
    .executeTakeFirstOrThrow();
  await trx
    .updateTable("conversations")
    .set({ updated_at: message.created_at })
    .where("id", "=", thread.id)
    .execute();
  await publishConversationMessageData(trx, thread.id, message.id);

  return message.id;
}
