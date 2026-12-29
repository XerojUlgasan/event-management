import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

/** SELECT … FOR UPDATE — serialises concurrent saves on the same record. */
export const lockShowcaseRecordData = (
  db: Transaction<DB>,
  id: string,
  organizerId?: string,
) =>
  db
    .selectFrom("showcase_records")
    .selectAll()
    .where("id", "=", id)
    .$if(organizerId !== undefined, (q) =>
      q.where("organizer_id", "=", organizerId!),
    )
    .forUpdate()
    .executeTakeFirst();
