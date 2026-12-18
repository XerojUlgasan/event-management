import { messageProcessingSelection } from "./message-processing.js";
import { messageImagesSelection } from "./message-images.js";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { sharedCatalogDestinationSelection } from "../inquiries/catalog.js";

type Database = Kysely<DB>;

export const handoffAcknowledgementSelection = sql<boolean>`exists (
  select 1 from ai_tool_calls as handoff
  where handoff.assistant_message_id = m.id
    and handoff.tool_name = 'requestHumanHandoff'
    and handoff.status = 'succeeded'
)`.as("handoff_acknowledgement");

export const deliveredQuotationDaySelection = sql<string | null>`(
  select quote.event_day_id from event_days_quotations quote
  join event_days day on day.id = quote.event_day_id
  join booking_requests booking on booking.id = day.booking_request_id
  join conversations conversation on conversation.id = m.conversation_id
  where quote.id = m.quotation_id
    and quote.status in ('sent', 'superseded') and quote.sent_at is not null
    and booking.submitted_at is not null
    and conversation.booking_request_id = booking.id
    and conversation.organizer_id = booking.organizer_id
    and conversation.customer_id = booking.customer_id
)`.as("quotation_event_day_id");

export function selectMessageColumnsData(db: Database, conversationId: string) {
  return db
    .selectFrom("messages as m")
    .leftJoin("users as sender", "sender.id", "m.sender_id")
    .select((eb) => [
      messageImagesSelection(),
      messageProcessingSelection(),
      handoffAcknowledgementSelection,
      sharedCatalogDestinationSelection(),
      "m.id",
      "m.guest_origin",
      "m.reply_to_message_id",
      "m.conversation_id",
      "m.sender_id",
      "m.sender_role",
      "m.body",
      "m.quotation_id",
      deliveredQuotationDaySelection,
      "m.inquiry_milestone",
      "m.shared_catalog",
      "m.catalog_browse",
      "m.catalog_recommendations",
      "m.suggested_replies",
      "m.created_at",
      "m.read_at",
      eb.ref("sender.display_name").as("sender_display_name"),
      eb.ref("sender.email").as("sender_email"),
    ])
    .where("m.conversation_id", "=", conversationId);
}
