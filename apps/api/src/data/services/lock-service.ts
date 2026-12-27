import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export const lockServiceData = (
  db: Transaction<DB>,
  id: string,
  organizerId?: string,
) =>
  db
    .selectFrom(currentCatalog("services", "services"))
    .selectAll()
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .forUpdate()
    .executeTakeFirst();
