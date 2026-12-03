import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

import { selectConversationColumnsData } from "./select-conversation-columns.js";

type Database = Kysely<DB>;

export async function findConversationData(
  db: Database,
  id: string,
  organizerId?: string,
) {
  return selectConversationColumnsData(db)
    .where("c.id", "=", id)
    .$if(Boolean(organizerId), (query) =>
      query
        .where("c.organizer_id", "=", organizerId!)
        .where("br.storefront_request_id", "is not", null),
    )
    .executeTakeFirst();
}
