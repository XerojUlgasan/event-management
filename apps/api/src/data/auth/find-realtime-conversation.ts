import { sql, type Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import type { SessionContext } from "../../types/hono.js";
import { canAdminAccessOrganizer } from "./can-admin-access-organizer.js";

export function findRealtimeConversationData(
  db: Kysely<DB>,
  session: SessionContext,
  conversationId: string,
) {
  return db
    .selectFrom("conversations")
    .innerJoin("sessions", (join) =>
      join.on("sessions.id", "=", session.sessionId),
    )
    .innerJoin("users", "users.id", "sessions.user_id")
    .select("conversations.id as conversationId")
    .where("conversations.id", "=", conversationId)
    .where("conversations.customer_id", "is not", null)
    .where("conversations.guest_identity_id", "is", null)
    .where("sessions.user_id", "=", session.user.id)
    .where("sessions.expires_at", ">", new Date())
    .where(({ eb, and, or }) =>
      or([
        and([
          eb("users.role", "!=", "super_admin"),
          eb.not(organizerAssistantPredicate("conversations.ai_handoff")),
          canAdminAccessOrganizer(
            sql.ref("conversations.organizer_id"),
            session.user.id,
          ),
        ]),
        and([
          eb("users.role", "!=", "super_admin"),
          eb("conversations.customer_id", "=", session.user.id),
        ]),
      ]),
    )
    .executeTakeFirst();
}
