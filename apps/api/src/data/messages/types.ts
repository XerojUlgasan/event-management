import type { CatalogDestination } from "../inquiries/catalog.js";
import type { Selectable } from "kysely";
import type { Conversations, Messages } from "../../db/types.js";

export type ConversationWithCustomer = Pick<
  Selectable<Conversations>,
  | "id"
  | "organizer_id"
  | "customer_id"
  | "booking_request_id"
  | "created_at"
  | "updated_at"
> & {
  organizer_name: string | null;
  organizer_slug: string | null;
  customer_display_name: string | null;
  customer_email: string | null;
  is_storefront_inquiry: boolean;
  event_type: string | null;
  event_preferred_date: string | null;
  event_starts_at: Date | null;
  event_ends_at: Date | null;
};

export type MessageWithSender = Pick<
  Selectable<Messages>,
  | "id"
  | "conversation_id"
  | "sender_id"
  | "sender_role"
  | "body"
  | "quotation_id"
  | "shared_catalog"
  | "created_at"
  | "read_at"
> & {
  inquiry_milestone?: string | null;
  shared_catalog_destination?: CatalogDestination | null;
  images?: unknown[];
  sender_display_name: string | null;
  sender_email: string | null;
};
