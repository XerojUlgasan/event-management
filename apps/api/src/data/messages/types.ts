import type { CatalogDestination } from "../inquiries/catalog.js";
import type { Selectable } from "kysely";
import type { Conversations, Messages } from "../../db/types.js";

type ConversationRow = Omit<
  Selectable<Conversations>,
  "conversation_memory" | "inquiry_attention"
>;

export type ConversationWithCustomer = ConversationRow & {
  is_organizer_assistant: boolean;
  organizer_name: string | null;
  organizer_slug: string | null;
  last_activity_at: Date;
  ai_reply_pending: boolean;
  customer_display_name: string | null;
  customer_email: string | null;
  package_name: string | null;
  booking_request_id: string | null;
  booking_request_reference: string | null;
  text_only: boolean;
  is_storefront_inquiry: boolean;
  package_id: string | null;
  event_type: string | null;
  event_preferred_date: string | null;
  event_starts_at: Date | null;
  event_ends_at: Date | null;
  guest_count: number | null;
};

export type MessageWithSender = Omit<
  Selectable<Messages>,
  "inquiry_reply" | "inquiry_milestone"
> & {
  inquiry_milestone?: string | null;
  shared_catalog_destination?: CatalogDestination | null;
  images?: unknown[];
  handoff_acknowledgement?: boolean;
  processing?:
    | import("@event-management/contracts/message-images").MessageProcessing
    | null;
  sender_display_name: string | null;
  sender_email: string | null;
};
