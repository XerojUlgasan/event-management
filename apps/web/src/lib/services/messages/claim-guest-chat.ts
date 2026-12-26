import { claimGuestChat } from "../../data/messages/guest";
import {
  customerConversationPath,
  storefrontCustomerPath,
} from "../../navigation/workspace-navigation";

export async function claimGuestChatDestination(id: string) {
  const { conversationId, organizerSlug } = await claimGuestChat(id);

  return storefrontCustomerPath(
    customerConversationPath(conversationId),
    organizerSlug,
  );
}
