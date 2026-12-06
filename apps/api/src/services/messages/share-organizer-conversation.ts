import { sql, type Kysely } from "kysely";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import type { DB } from "../../db/types.js";
import {
  isOrganizerStaffHandoff,
  organizerChatPredicate,
  organizerStaffHandoff,
} from "../../utils/ai-handoff.js";

export function shareOrganizerConversationService(
  db: Kysely<DB>,
  conversationId: string,
  customerId: string,
) {
  return db.transaction().execute(async (trx) => {
    const conversation = await trx
      .selectFrom("conversations")
      .select(["organizer_id", "ai_handoff", "ai_version"])
      .where("id", "=", conversationId)
      .where("customer_id", "=", customerId)
      .where("guest_identity_id", "is", null)
      .where(organizerChatPredicate("ai_handoff"))
      .forUpdate()
      .executeTakeFirst();

    if (!conversation) return null;

    if (isOrganizerStaffHandoff(conversation.ai_handoff))
      return { aiVersion: conversation.ai_version };

    const aiVersion = conversation.ai_version + 1;

    await trx
      .updateTable("conversations")
      .set({
        ai_handoff: organizerStaffHandoff,
        ai_enabled: false,
        ai_version: aiVersion,
        updated_at: sql<Date>`clock_timestamp()`,
      })
      .where("id", "=", conversationId)
      .executeTakeFirstOrThrow();

    await createNotificationData(
      trx,
      { role: "member", organizerId: conversation.organizer_id },
      conversationId,
      {
        type: "human_review_requested",
        payload: { conversationId, organizerId: conversation.organizer_id },
      },
    );

    return { aiVersion };
  });
}
