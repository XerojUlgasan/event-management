import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { SessionContext } from "../../types/hono.js";
import { findRealtimeConversationData } from "../../data/auth/find-realtime-conversation.js";
import {
  getRealtimeTokenLifetime,
  signRealtimeToken,
  type RealtimeTokenTarget,
} from "../../utils/auth/sign-realtime-token.js";

export async function issueRealtimeTokenService(
  db: Kysely<DB>,
  session: SessionContext,
  requestedTarget: RealtimeTokenTarget,
  organizerId: string | null,
) {
  if (organizerId) {
    const membership = await db
      .selectFrom("organizer_memberships")
      .select("role")
      .where("organizer_id", "=", organizerId)
      .where("user_id", "=", session.user.id)
      .executeTakeFirst();

    if (!membership) return { kind: "not-found" as const };
  }

  const permittedTarget =
    "conversationId" in requestedTarget
      ? await findRealtimeConversationData(
          db,
          session,
          requestedTarget.conversationId,
          organizerId,
        )
      : requestedTarget;
  const lifetime = getRealtimeTokenLifetime(session.expiresAt);

  if (lifetime.expiresAt <= lifetime.issuedAt)
    return { kind: "session-expired" as const };

  if (!permittedTarget) return { kind: "not-found" as const };

  try {
    const token = await signRealtimeToken(
      permittedTarget,
      session,
      lifetime,
      organizerId,
    );
    const expiresAt = new Date(lifetime.expiresAt * 1000).toISOString();
    const topicScope = organizerId ? `${organizerId}:` : "";
    const topic =
      "conversationId" in permittedTarget
        ? `conversation:${topicScope}${permittedTarget.conversationId}`
        : `notifications:${topicScope}${session.user.id}`;

    return { kind: "ok" as const, token, expiresAt, topic };
  } catch {
    return { kind: "unavailable" as const };
  }
}
