import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  updateConversationAiData,
  type OrganizerAiScope,
} from "../../data/messages/update-conversation-ai.js";

export async function updateConversationAiService(
  db: Kysely<DB>,
  id: string,
  aiEnabled: boolean,
  expectedAiVersion: number,
  scope?: OrganizerAiScope,
) {
  const result = await updateConversationAiData(
    db,
    id,
    aiEnabled,
    expectedAiVersion,
    scope,
  );

  if (result.kind === "ok") return result;

  return {
    kind: "error" as const,
    status: result.kind === "not-found" ? (404 as const) : (409 as const),
    error:
      result.kind === "not-found"
        ? "Conversation not found"
        : result.kind === "expired"
          ? "Guest conversation expired"
          : "Conversation changed. Refresh and try again.",
  };
}
