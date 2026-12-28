import { currentCatalog } from "./catalog-version.js";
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
    .selectFrom(currentCatalog("services", "services"))
    .selectAll()
    .where("organizer_id", "=", organizerId)
    .where("id", "in", ids)
    .orderBy("id")
    .forShare()
    .execute();

/** Includes archived packages, which still name the service. */
export const findAnyServiceContentsReferenceData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("package_version_services")
    .select("package_id as id")
    .where("service_id", "=", serviceId)
    .limit(1)
    .executeTakeFirst();

export const findServiceContentsReferencesData = (
  db: Database,
  serviceId: string,
) =>
  db
    .selectFrom("package_version_services as ps")
    .innerJoin(currentCatalog("packages", "p"), "p.version_id", "ps.package_version_id")
    .select("p.id")
    .where("p.archived_at", "is", null)
    .where("ps.service_id", "=", serviceId)
    .limit(1)
    .executeTakeFirst();

/** Current packages, private ones included, that follow this service. */
export const listStandaloneServicePackagesData = (
  db: Database,
  organizerId: string,
  serviceId: string,
) =>
  db
    .selectFrom("package_version_services as ps")
    .innerJoin(
      currentCatalog("packages", "p"),
      "p.version_id",
      "ps.package_version_id",
    )
    .select(["p.id", "p.name"])
    .where("p.organizer_id", "=", organizerId)
    .where("p.archived_at", "is", null)
    .where("p.deleted_at", "is", null)
    .where("ps.service_id", "=", serviceId)
    .where("ps.use_standalone_config", "=", true)
    .orderBy("p.name")
    .orderBy("p.id")
    .execute();
