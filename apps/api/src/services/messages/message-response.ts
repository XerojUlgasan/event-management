import type { ChatMessage } from "@event-management/contracts/messages";
import { parseAiHandoff } from "../../utils/ai-handoff.js";
import type { ConversationWithCustomer } from "../../data/messages/types.js";

export { messageDto } from "../../utils/message-dto.js";

export type MessageDto = ChatMessage;

export type ConversationDto = {
  id: string;
  organizerId: string | null;
  organizerSlug: string | null;
  organizerName: string | null;
  isOrganizerAssistant: boolean;
  textOnly: boolean;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  bookingRequestId: string | null;
  eventType: string | null;
  eventPreferredDate: string | null;
  eventStartsAt: string | null;
  eventEndsAt: string | null;
  aiEnabled: boolean;
  aiVersion: number;
  aiReplyPending: boolean;
  lastMessage: MessageDto | null;
  unreadCount: number;
  updatedAt: string;
  aiHandoff?: ReturnType<typeof parseAiHandoff>;
};

export function conversationDto(
  row: ConversationWithCustomer,
  lastMessage: MessageDto | null,
  unreadCount: number,
  viewer: "admin" | "customer" = "customer",
): ConversationDto {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    organizerSlug: row.organizer_slug,
    organizerName: row.organizer_name,
    isOrganizerAssistant: row.is_organizer_assistant,
    textOnly: row.text_only,
    customerId: row.customer_id,
    customerName: row.customer_display_name ?? row.customer_email ?? "Guest",
    customerEmail: row.customer_email,
    bookingRequestId: row.booking_request_id,
    eventType: row.event_type,
    eventPreferredDate: row.event_preferred_date,
    eventStartsAt: row.event_starts_at
      ? new Date(row.event_starts_at).toISOString()
      : null,
    eventEndsAt: row.event_ends_at
      ? new Date(row.event_ends_at).toISOString()
      : null,
    aiEnabled: row.ai_enabled,
    aiVersion: row.ai_version,
    aiReplyPending: row.ai_reply_pending,
    ...(viewer === "admin"
      ? { aiHandoff: parseAiHandoff(row.ai_handoff) }
      : {}),
    lastMessage,
    unreadCount,
    updatedAt: row.updated_at.toISOString(),
  };
}
