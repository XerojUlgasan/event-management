import { conversationActivity } from "../guest-chat/activity.js";
import { sql, type Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import type { DB } from "../../db/types.js";
import { conversationAiReplyPendingSelection } from "./message-processing.js";
import { storefrontConversation } from "../organizers/storefront-conversation.js";

type Database = Kysely<DB>;

export function selectConversationColumnsData(db: Database) {
  return db
    .selectFrom("conversations as c")
    .innerJoin("organizers as o", "o.id", "c.organizer_id")
    .leftJoin("users as customer", "customer.id", "c.customer_id")
    .leftJoin("booking_requests as br", (join) =>
      join
        .onRef("br.id", "=", "c.booking_request_id")
        .on("br.submitted_at", "is not", null),
    )
    .leftJoin("packages as p", "p.id", "br.package_id")
    .select((eb) => [
      "c.id",
      "c.organizer_id",
      organizerAssistantPredicate("c.ai_handoff").as("is_organizer_assistant"),
      "o.name as organizer_name",
      "o.slug as organizer_slug",
      "c.guest_identity_id",
      "c.claimed_guest_identity_id",
      conversationActivity().as("last_activity_at"),
      "c.guest_customer_message_count",
      "c.customer_id",
      "c.ai_enabled",
      "c.ai_version",
      conversationAiReplyPendingSelection(),
      "c.ai_handoff",
      eb.ref("br.id").as("booking_request_id"),
      "c.created_at",
      "c.updated_at",
      eb.ref("customer.display_name").as("customer_display_name"),
      eb.ref("customer.email").as("customer_email"),
      eb.ref("br.package_id").as("package_id"),
      eb.ref("p.name").as("package_name"),
      "br.reference as booking_request_reference",
      sql<boolean>`false`.as("text_only"),
      storefrontConversation("c").as("is_storefront_inquiry"),
      eb.ref("br.event_type").as("event_type"),
      eb.ref("br.preferred_date").as("event_preferred_date"),
      eb.ref("br.starts_at").as("event_starts_at"),
      eb.ref("br.ends_at").as("event_ends_at"),
      eb.ref("br.guest_count").as("guest_count"),
    ]);
}
