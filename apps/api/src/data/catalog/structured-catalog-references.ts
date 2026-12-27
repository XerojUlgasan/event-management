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

/** Holds the services so they cannot be archived or deleted before the save. */
export const lockAvailableServicesData = (
  trx: Transaction<DB>,
  organizerId: string,
  ids: string[],
) =>
  trx
    .selectFrom("services")
    .select(["id", "pricing_mode"])
    .where("organizer_id", "=", organizerId)
    .where("id", "in", ids)
    .where("archived_at", "is", null)
    .orderBy("id")
    .forShare()
    .execute();

const contentsIncludeService = (serviceId: string) =>
  sql<boolean>`exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(contents -> 'inclusions') = 'array'
        then contents -> 'inclusions' else '[]'::jsonb end
    ) as inclusion
    where inclusion ->> 'type' = 'service'
      and lower(inclusion ->> 'service_id') = ${serviceId.toLowerCase()}
  )`;

/** Includes archived packages, which still name the service. */
export const findAnyServiceContentsReferenceData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("packages")
    .select("id")
    .where(contentsIncludeService(serviceId))
    .limit(1)
    .executeTakeFirst();

export const findServiceContentsReferencesData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("packages")
    .select("id")
    .where("archived_at", "is", null)
    .where(contentsIncludeService(serviceId))
    .limit(1)
    .executeTakeFirst();

export const listActiveServicePackageReferencesData = (
  db: Database,
  organizerId: string,
  serviceId: string,
) =>
  db
    .selectFrom("packages")
    .select(["id", "name", "package_type"])
    .where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null)
    .where(contentsIncludeService(serviceId))
    .orderBy("name")
    .execute();
