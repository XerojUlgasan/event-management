import { storefrontConversation } from "../organizers/storefront-conversation.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

import { selectConversationColumnsData } from "./select-conversation-columns.js";

type Database = Kysely<DB>;

export async function findConversationData(
  db: Database,
  id: string,
  organizerId?: string,
  storefrontOnly = false,
) {
  return selectConversationColumnsData(db)
    .where("c.id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("c.organizer_id", "=", organizerId!),
    )
    .$if(storefrontOnly, (query) => query.where(storefrontConversation("c")))
    .executeTakeFirst();
}
