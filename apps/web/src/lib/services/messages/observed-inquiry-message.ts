import type {
  ChatConversation,
  ChatMessage,
} from "../../data/messages/conversations";

export function observedInquiryCustomerMessageId(
  conversation: ChatConversation | null,
  messages: ChatMessage[],
) {
  if (!conversation?.bookingRequestId || !conversation.customerId) return;

  // Guest messages keep a null sender when a customer claims the conversation.
  return messages.findLast(
    (message) =>
      message.senderRole === "customer" &&
      message.senderId === conversation.customerId,
  )?.id;
}
