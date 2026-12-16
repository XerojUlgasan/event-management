import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { ensureConversationData } from "../../data/messages/ensure-conversation.js";
import { ensureOrganizerAssistantConversationData } from "../../data/messages/organizer-assistant-conversation.js";
import { ensureStorefrontDirectConversationData } from "../../data/messages/storefront-direct-conversation.js";

import { getConversationThreadService } from "./get-conversation-thread.js";

export async function getCustomerConversationService(
  db: Kysely<DB>,
  customerId: string,
  limit?: number,
  cursor?: string,
  organizerId?: string,
  kind?: "storefront_direct",
) {
  const ensureOrganizerConversation =
    kind === "storefront_direct"
      ? ensureStorefrontDirectConversationData
      : ensureOrganizerAssistantConversationData;
  const conversation = organizerId
    ? await ensureOrganizerConversation(db, customerId, organizerId)
    : await ensureConversationData(db, customerId);

  return getConversationThreadService(
    db,
    conversation,
    "customer",
    limit,
    cursor,
  );
}
