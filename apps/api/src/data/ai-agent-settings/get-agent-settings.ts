import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function getAgentSettingsData(db: Kysely<DB>) {
  return db
    .selectFrom("ai_agent_settings")
    .selectAll()
    .where("id", "=", 1)
    .where(
      sql<boolean>`organizer_id is not distinct from gather_organizer_access.current_organizer_id()`,
    )
    .executeTakeFirstOrThrow();
}
