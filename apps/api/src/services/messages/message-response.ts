import type { ChatMessage } from "@event-management/contracts/messages";
import type { ConversationWithCustomer } from "../../data/messages/types.js";

export { messageDto } from "../../utils/message-dto.js";

export type MessageDto = ChatMessage;

export type ConversationDto = {
  id: string;
  organizerId: string | null;
  organizerSlug: string | null;
  organizerName: string | null;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  bookingRequestId: string | null;
  eventType: string | null;
  eventPreferredDate: string | null;
  eventStartsAt: string | null;
  eventEndsAt: string | null;
  lastMessage: MessageDto | null;
  unreadCount: number;
  updatedAt: string;
};

export function conversationDto(
  row: ConversationWithCustomer,
  lastMessage: MessageDto | null,
  unreadCount: number,
  _viewer: "admin" | "customer" = "customer",
): ConversationDto {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    organizerSlug: row.organizer_slug,
    organizerName: row.organizer_name,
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
    lastMessage,
    unreadCount,
    updatedAt: row.updated_at.toISOString(),
  };
}
