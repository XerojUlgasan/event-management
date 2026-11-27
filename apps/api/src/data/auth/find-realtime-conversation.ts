import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { SessionContext } from "../../types/hono.js";

export function findRealtimeConversationData(
  db: Kysely<DB>,
  session: SessionContext,
  conversationId: string,
  organizerId: string | null,
) {
  return db
    .selectFrom("conversations")
    .innerJoin("sessions", (join) =>
      join.on("sessions.id", "=", session.sessionId),
    )
    .select("conversations.id as conversationId")
    .where("conversations.id", "=", conversationId)
    .where(
      sql<boolean>`conversations.organizer_id is not distinct from ${organizerId}::uuid`,
    )
    .where("conversations.customer_id", "is not", null)
    .where("conversations.guest_identity_id", "is", null)
    .where("sessions.user_id", "=", session.user.id)
    .where("sessions.expires_at", ">", new Date())
    .$if(session.user.role !== "admin", (query) =>
      query.where("conversations.customer_id", "=", session.user.id),
    )
    .executeTakeFirst();
}
