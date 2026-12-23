import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findCatalogVenueData = (
  db: Database,
  organizerId: string,
  venueId: string,
) =>
  db
    .selectFrom("venues")
    .select(["id", "archived_at"])
    .where("organizer_id", "=", organizerId)
    .where("id", "=", venueId)
    .executeTakeFirst();

export const findCatalogServicesData = (
  db: Database,
  organizerId: string,
  ids: string[],
) =>
  db
    .selectFrom("services")
    .select("id")
    .where("organizer_id", "=", organizerId)
    .where("id", "in", ids)
    .execute();

export const findServiceContentsReferencesData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("packages")
    .select("id")
    .where("archived_at", "is", null)
    .where(
      sql<boolean>`contents -> 'inclusions' @> ${JSON.stringify([
        { type: "service", service_id: serviceId },
      ])}::jsonb`,
    )
    .limit(1)
    .executeTakeFirst();
