import { servicePricingSchema } from "@event-management/contracts/catalog-service-terms";
import { initialOrganizerId } from "../../constants/organizers.js";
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

  let packageQuery = publishedPackages(trx, organizerId ?? initialOrganizerId)
    .select(["id", "name", "price", "max_guests", "updated_at", "canvas"])
    .select(utcTimestampSql("updated_at").as("revision"));

  if (lock) packageQuery = packageQuery.forUpdate();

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
  const services = await readPublishedBookingServices(
    trx,
    organizerId ?? initialOrganizerId,
    serviceIds,
    lock,
  );

  return { organizer, pkg, venue, services };
}

export async function readPublishedBookingServices(
  trx: Transaction<DB>,
  organizerId: string,
  serviceIds: string[],
  lock: boolean,
) {
  let serviceQuery = publishedServices(trx, organizerId)
    .select([
      "id",
      "name",
      "updated_at",
      "hourly_rate_pesos",
      "fixed_price_pesos",
      "included_hours",
    ])
    .select(utcTimestampSql("updated_at").as("revision"))
    .orderBy("id");

  if (lock) serviceQuery = serviceQuery.forUpdate();

  const rows = serviceIds.length
    ? await serviceQuery.where("id", "in", serviceIds).execute()
    : [];

  return new Map(
    rows.map((row) => {
      const pricing = servicePricingSchema.safeParse({
        hourlyRatePesos: row.hourly_rate_pesos,
        fixedPricePesos: row.fixed_price_pesos,
        includedHours: row.included_hours,
      });

      return [row.id, { ...row, catalogPricing: pricing.data }] as const;
    }),
  );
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
