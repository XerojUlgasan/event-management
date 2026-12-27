import { currentCatalog } from "../catalog/catalog-version.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export async function lockServiceData(
  db: Transaction<DB>,
  id: string,
  organizerId?: string,
) {
  const locked = await db.selectFrom("services").select("id")
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) => query.where("organizer_id", "=", organizerId!))
    .where("deleted_at", "is", null)
    .forUpdate().executeTakeFirst();

  if (!locked) return undefined;

  return db
    .selectFrom(currentCatalog("services", "services"))
    .selectAll()
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .executeTakeFirst();
}
