import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { lockVenueData } from "../../data/venues/venue-queries.js";
import { serviceError } from "../../utils/service-result.js";
import { nextUpdate } from "../packages/package-rules.js";
import { adminVenueDto } from "./save-venue.js";

export async function archiveVenueService(
  db: Kysely<DB>,
  organizerId: string,
  id: string,
) {
  return db.transaction().execute(async (trx) => {
    const current = await lockVenueData(trx, organizerId, id);

    if (!current) return serviceError("Venue not found.", 404);

    const updated = await trx
      .updateTable("venues")
      .set({
        archived_at: new Date(),
        updated_at: nextUpdate(current.updated_at),
      })
      .where("id", "=", id)
      .where("organizer_id", "=", organizerId)
      .returning(["archived_at", "updated_at"])
      .executeTakeFirstOrThrow();

    return adminVenueDto({ ...current, ...updated });
  });
}
