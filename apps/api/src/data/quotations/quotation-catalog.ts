import type { Database } from "./quotation-revision.js";

export function quotationServicesData(
  db: Database,
  organizerId: string,
  ids: string[],
  lock: boolean,
) {
  if (!ids.length) return [];

  return db
    .selectFrom("services")
    .select([
      "id",
      "name",
      "fixed_price_pesos",
      "included_hours",
      "hourly_rate_pesos",
      "archived_at",
    ])
    .where("id", "in", ids)
    .where("organizer_id", "=", organizerId)
    .orderBy("id")
    .$if(lock, (query) => query.forShare())
    .execute();
}

export function quotationVenuesData(
  db: Database,
  organizerId: string,
  ids: string[],
  lock: boolean,
) {
  if (!ids.length) return [];

  return db
    .selectFrom("venues")
    .select(["id", "name", "fixed_price_pesos", "archived_at"])
    .where("id", "in", ids)
    .where("organizer_id", "=", organizerId)
    .orderBy("id")
    .$if(lock, (query) => query.forShare())
    .execute();
}
