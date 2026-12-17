import { sql } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { storefrontConversation } from "../organizers/storefront-conversation.js";

export function organizerReadableConversation(
  table: string,
  inquiryOnly = false,
) {
  const organizerId = sql.ref(`${table}.organizer_id`);

  return sql<boolean>`${organizerId} is not null
    and not ${organizerAssistantPredicate(`${table}.ai_handoff`)}
    and ${
      inquiryOnly
        ? storefrontConversation(table)
        : sql<boolean>`(
          exists (
            select 1 from booking_requests booking
            where booking.id = ${sql.ref(`${table}.booking_request_id`)}
              and booking.organizer_id = ${organizerId}
              and booking.customer_id = ${sql.ref(`${table}.customer_id`)}
              and booking.submitted_at is not null
          )
          or exists (
            select 1 from messages message
            where message.conversation_id = ${sql.ref(`${table}.id`)}
              and message.sender_role in ('customer', 'admin')
          )
        )`
    }`;
}
