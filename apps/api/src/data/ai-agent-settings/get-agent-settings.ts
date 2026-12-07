import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

function agentSettingsQuery(db: Kysely<DB>, organizerId?: string) {
  return db
    .selectFrom("ai_agent_settings")
    .selectAll()
    .where(
      "organizer_id",
      "=",
      organizerId ?? sql<string>`current_setting('clemora.organizer_id')::uuid`,
    )
    .where("id", "=", 1);
}

export function getAgentSettingsData(db: Kysely<DB>) {
  return agentSettingsQuery(db).executeTakeFirstOrThrow();
}

export function getOrganizerAgentSettingsData(
  db: Kysely<DB>,
  organizerId: string,
) {
  return agentSettingsQuery(db, organizerId).executeTakeFirst();
}
