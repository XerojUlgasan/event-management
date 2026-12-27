import type { Kysely, Transaction } from "kysely";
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

/** Includes archived packages, which still name the service. */
export const findAnyServiceContentsReferenceData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("package_services")
    .select("package_id as id")
    .where("service_id", "=", serviceId)
    .limit(1)
    .executeTakeFirst();

export const findServiceContentsReferencesData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("package_services as ps")
    .innerJoin("packages as p", "p.id", "ps.package_id")
    .select("p.id")
    .where("p.archived_at", "is", null)
    .where("ps.service_id", "=", serviceId)
    .limit(1)
    .executeTakeFirst();

export const listActiveServicePackageReferencesData = (
  db: Database,
  organizerId: string,
  serviceId: string,
) =>
  db
    .selectFrom("package_services as ps")
    .innerJoin("packages as p", "p.id", "ps.package_id")
    .select([
      "p.id",
      "p.name",
      "p.package_type",
      "ps.included_pax",
      "ps.included_minutes",
    ])
    .where("p.organizer_id", "=", organizerId)
    .where("p.archived_at", "is", null)
    .where("ps.service_id", "=", serviceId)
    .orderBy("p.name")
    .execute();
