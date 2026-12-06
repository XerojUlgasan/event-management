import { storefrontConversation } from "../organizers/storefront-conversation.js";
import type { Kysely } from "kysely";
import { managedConversationScope } from "../organizers/admin-organizer-access.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";
import { selectConversationColumnsData } from "./select-conversation-columns.js";

export type ConversationViewer =
  | { customerId: string; reference?: string }
  | { organizerId: string; storefrontOnly?: boolean }
  | { adminUserId: string };

export async function listConversationsData(
  db: Kysely<DB>,
  limit: number,
  viewer: ConversationViewer,
  cursor?: { updatedAt: string; id: string },
) {
  let query = selectConversationColumnsData(db).select(
    utcTimestampSql("c.updated_at").as("cursor_updated_at"),
  );

  if ("customerId" in viewer) {
    query = query.where("c.customer_id", "=", viewer.customerId);

    if (viewer.reference)
      query = query.where("br.reference", "=", viewer.reference);
  } else if ("organizerId" in viewer) {
    query = query
      .where("c.organizer_id", "=", viewer.organizerId)
      .where((eb) => eb.not(organizerAssistantPredicate("c.ai_handoff")));

    if (viewer.storefrontOnly) query = query.where(storefrontConversation("c"));
  } else {
    query = query.where(managedConversationScope(viewer.adminUserId));
  }

  if (cursor)
    query = query.where(
      keysetPredicate("c.updated_at", "c.id", cursor.updatedAt, cursor.id, "<"),
    );

  return query
    .orderBy("c.updated_at", "desc")
    .orderBy("c.id", "desc")
    .limit(limit + 1)
    .execute();
}
