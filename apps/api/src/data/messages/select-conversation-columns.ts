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
    .leftJoin("organizers as o", "o.id", "c.organizer_id")
    .leftJoin("users as customer", "customer.id", "c.customer_id")
    .leftJoin("booking_requests as br", (join) =>
      join
        .onRef("br.id", "=", "c.booking_request_id")
        .on("br.submitted_at", "is not", null),
    )
    .leftJoin("packages as p", "p.id", "br.package_id")
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("event_days")
          .select(["day", "starts_at", "ends_at"])
          .whereRef("booking_request_id", "=", "br.id")
          .where("status", "in", ["requested", "scheduled"])
          .orderBy("day")
          .limit(1)
          .as("first_request"),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      "c.id",
      "c.organizer_id",
      "c.kind",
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
      sql<string | null>`first_request.day::text`.as("event_preferred_date"),
      eb.ref("first_request.starts_at").as("event_starts_at"),
      eb.ref("first_request.ends_at").as("event_ends_at"),
      sql<
        number | null
      >`(case when br.agreed_details ? 'guestCount' then br.agreed_details else br.inquiry_details end ->> 'guestCount')::integer`.as(
        "guest_count",
      ),
    ]);
}
