import { utcTimestampSql } from "../../utils/sql-page.js";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import {
  publishedPackages,
  publishedServices,
} from "../organizers/organizers.js";
import { activeVenues } from "../venues/venue-queries.js";

export async function readBookingDraftCatalog(
  trx: Transaction<DB>,
  packageId: string | undefined,
  serviceIds: string[],
  lock: boolean,
  organizerScope?: { id: string; venueId?: string },
) {
  const organizerId = organizerScope?.id;
  const organizer = organizerId
    ? await readPublishedDraftOrganizer(trx, organizerId, lock)
    : undefined;

  let packageQuery = (
    organizerId
      ? publishedPackages(trx, organizerId)
      : trx
          .selectFrom("packages")
          .where("package_type", "=", "catalog")
          .where("archived_at", "is", null)
          .where("published_at", "is not", null)
  )
    .select(["id", "name", "price", "max_guests", "updated_at", "canvas"])
    .select(utcTimestampSql("updated_at").as("revision"));
  let serviceQuery = (
    organizerId
      ? publishedServices(trx, organizerId)
      : trx.selectFrom("services").where("archived_at", "is", null)
  )
    .select(["id", "name"])
    .select(utcTimestampSql("updated_at").as("revision"))
    .orderBy("id");

  if (lock) {
    packageQuery = packageQuery.forUpdate();
    serviceQuery = serviceQuery.forUpdate();
  }

  const pkg = packageId
    ? await packageQuery.where("id", "=", packageId).executeTakeFirst()
    : undefined;
  // Match the storefront write's organizer, package, venue, service order.
  const venueQuery = organizerScope?.venueId
    ? activeVenues(trx, organizerScope.id)
        .select(["id", "name", "location"])
        .select(utcTimestampSql("updated_at").as("revision"))
        .where("published_at", "is not", null)
        .where("id", "=", organizerScope.venueId)
    : undefined;
  const venue = await (
    lock ? venueQuery?.forUpdate() : venueQuery
  )?.executeTakeFirst();
  const rows = serviceIds.length
    ? await serviceQuery.where("id", "in", serviceIds).execute()
    : [];

  return {
    organizer,
    pkg,
    venue,
    services: new Map(rows.map((row) => [row.id, row])),
  };
}

function readPublishedDraftOrganizer(
  trx: Transaction<DB>,
  organizerId: string,
  lock: boolean,
) {
  const query = trx
    .selectFrom("organizers")
    .select(["id", "name"])
    .where("id", "=", organizerId)
    .where("published_at", "is not", null);

  return (lock ? query.forShare() : query).executeTakeFirst();
}
