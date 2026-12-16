import { sql, type Kysely } from "kysely";
import { organizerReadableConversation } from "../messages/conversation-access.js";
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
    .where("sessions.user_id", "=", session.user.id)
    .where("sessions.expires_at", ">", new Date())
    .where("users.role", "!=", "super_admin")
    .where(({ eb, and, or }) =>
      or([
        and([
          organizerReadableConversation("conversations"),
          or([
            eb("conversations.kind", "=", "storefront_direct"),
            and([
              eb("conversations.customer_id", "is not", null),
              eb("conversations.guest_identity_id", "is", null),
            ]),
          ]),
          canAdminAccessOrganizer(
            sql.ref("conversations.organizer_id"),
            session.user.id,
          ),
        ]),
        and([
          eb("conversations.customer_id", "=", session.user.id),
          eb("conversations.guest_identity_id", "is", null),
        ]),
      ]),
    )
    .executeTakeFirst();
}
