import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findServiceData = (
  db: Database,
  id: string,
  organizerId?: string,
) =>
  db
    .selectFrom("services")
    .selectAll()
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .executeTakeFirst();
