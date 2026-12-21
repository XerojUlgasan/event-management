import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createConversationData } from "../../data/messages/create-conversation.js";
import { createStorefrontDirectConversationData } from "../../data/messages/storefront-direct-conversation.js";
import { getConversationThreadService } from "./get-conversation-thread.js";

export async function createCustomerConversationService(
  db: Kysely<DB>,
  customerId: string,
  organizerId?: string,
) {
  const conversation = organizerId
    ? await createStorefrontDirectConversationData(db, customerId, organizerId)
    : await createConversationData(db, customerId);

  return getConversationThreadService(db, conversation, "customer");
}
