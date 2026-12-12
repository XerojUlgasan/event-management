import { inquiryFilterSchema } from "@event-management/contracts/inquiry-desk";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  inquiryAttentionQuery,
  inquiryFilters,
  type InquiryScope,
} from "./attention.js";
import { storefrontConversation } from "../organizers/storefront-conversation.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";

export function conversationInboxRows(db: Kysely<DB>, scope: InquiryScope) {
  const inquiries = inquiryAttentionQuery(db, scope)
    .selectAll()
    .select(
      inquiryFilterSchema.options.map((key) => inquiryFilters[key].as(key)),
    )
    .as("i");

  const chats = db
    .selectFrom("conversations as c")
    .leftJoin("users as customer", "customer.id", "c.customer_id")
    .where("c.organizer_id", "=", scope.organizerId)
    .where((eb) => eb.not(organizerAssistantPredicate("c.ai_handoff")))
    .$if(scope.storefrontOnly, (q) => q.where(storefrontConversation("c")))
    .select([
      "c.id",
      "c.updated_at",
      "c.ai_enabled",
      "c.ai_handoff",
      "customer.display_name",
      "customer.email",
    ])
    .as("chat");

  // The two sources include standalone chats and submitted events without a chat.
  const rows = db
    .selectFrom(inquiries)
    .fullJoin(chats, "chat.id", "i.conversation_id")
    .select([
      "i.id as inquiry_id",
      "chat.id as conversation_id",
      "chat.ai_enabled",
      sql<boolean>`coalesce(chat.ai_handoff @> '{"pending":true}'::jsonb, false)`.as(
        "needs_organizer",
      ),
      "i.event_type",
      "i.last_customer_message_id",
      "i.waiting_message_id",
      "i.next_action",
      "i.closed",
      "i.confirmed",
      "i.new",
      "i.needs_reply",
      "i.waiting",
      "i.follow_up_due",
      "i.history",
      sql<boolean>`coalesce(i.all_open, true)`.as("all_open"),
      sql<string>`coalesce(nullif(trim(i.inquiry_details #>> '{contact,name}'), ''), chat.display_name, chat.email, 'Guest')`.as(
        "customer_name",
      ),
      sql<Date>`greatest(chat.updated_at, i.submitted_at)`.as("activity_at"),
      sql<string>`coalesce('c:' || chat.id, 'i:' || i.id)`.as("row_key"),
    ]);

  return db.selectFrom(rows.as("inbox"));
}
