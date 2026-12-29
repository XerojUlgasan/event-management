import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const unpublishShowcaseRecordData = (
  db: Database,
  id: string,
  now: Date,
  organizerId?: string,
) =>
  db
    .updateTable("showcase_records")
    .set({ published_at: null, updated_at: now })
    .where("id", "=", id)
    .$if(organizerId !== undefined, (q) =>
      q.where("organizer_id", "=", organizerId!),
    )
    .returning("id")
    .executeTakeFirst();
