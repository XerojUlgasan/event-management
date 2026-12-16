import type { GuestDatabase } from "../../data/guest-chat/guest-conversation.js";
import { bootstrapGuestConversationData } from "../../data/guest-chat/guest-conversation.js";
import { getGuestChatService } from "./get-conversation.js";

export async function bootstrapGuestChatService(
  db: GuestDatabase,
  token: string,
  organizerId?: string,
  kind?: "storefront_direct",
) {
  const conversation = await bootstrapGuestConversationData(
    db,
    token,
    organizerId,
    kind,
  );

  return getGuestChatService(db, conversation.id, token);
}
