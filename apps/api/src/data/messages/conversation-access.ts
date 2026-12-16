import { sql } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { storefrontConversation } from "../organizers/storefront-conversation.js";

export function organizerReadableConversation(
  table: string,
  inquiryOnly = false,
) {
  const kind = sql.ref(`${table}.kind`);
  const legacy = sql<boolean>`${kind} = 'legacy'`;

  return sql<boolean>`not ${organizerAssistantPredicate(`${table}.ai_handoff`)}
    and (${
      inquiryOnly
        ? sql<boolean>`${legacy} and ${storefrontConversation(table)}`
        : sql<boolean>`${legacy} or (${kind} = 'storefront_direct' and exists (
          select 1 from messages direct_message
          where direct_message.conversation_id = ${sql.ref(`${table}.id`)}
            and direct_message.sender_role = 'customer'
        ))`
    })`;
}
