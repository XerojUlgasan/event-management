import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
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
  organizerId: string,
  days: Array<{
    packageId?: string | null;
    venueId?: string | null;
    services?: Array<{ serviceId: string }>;
  }>,
  lock: boolean,
) {
  const organizer = await readPublishedDraftOrganizer(trx, organizerId, lock);

  const packageIds = [
    ...new Set(days.flatMap((day) => (day.packageId ? [day.packageId] : []))),
  ].sort();

  const venueIds = [
    ...new Set(days.flatMap((day) => (day.venueId ? [day.venueId] : []))),
  ].sort();

  const serviceIds = [
    ...new Set(
      days.flatMap(
        (day) => day.services?.map((service) => service.serviceId) ?? [],
      ),
    ),
  ].sort();

  const packageQuery = publishedPackages(trx, organizerId)
    .select(["id", "name", "price", "max_guests", "updated_at"])
    .select(utcTimestampSql("updated_at").as("revision"))
    .where("id", "in", packageIds)
    .orderBy("id");
  const venueQuery = activeVenues(trx, organizerId)
    .select(["id", "name", "location"])
    .select(utcTimestampSql("updated_at").as("revision"))
    .where("published_at", "is not", null)
    .where("id", "in", venueIds)
    .orderBy("id");
  const packages = packageIds.length
    ? await (lock ? packageQuery.forUpdate() : packageQuery).execute()
    : [];
  const venues = venueIds.length
    ? await (lock ? venueQuery.forUpdate() : venueQuery).execute()
    : [];
  const services = await readPublishedBookingServices(
    trx,
    organizerId,
    serviceIds,
    lock,
  );

  return {
    organizer,
    packages: new Map(packages.map((row) => [row.id, row])),
    venues: new Map(venues.map((row) => [row.id, row])),
    services,
  };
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
      "pricing_mode",
      "base_price_minor",
      "rate_unit",
      "minimum_pax",
      "included_pax",
      "included_minutes",
      "extra_pax_rate_minor",
      "extra_hour_rate_minor",
      "maximum_pax",
      "maximum_minutes",
    ])
    .select(utcTimestampSql("updated_at").as("revision"))
    .orderBy("id");

  if (lock) serviceQuery = serviceQuery.forUpdate();

  const rows = serviceIds.length
    ? await serviceQuery.where("id", "in", serviceIds).execute()
    : [];

  return new Map(
    rows.map((row) => [
      row.id,
      {
        ...row,
        // Part of the review fingerprint, so a price change makes it stale.
        catalogPricing: {
          pricingMode: row.pricing_mode,
          basePriceMinor: row.base_price_minor,
          rateUnit: row.rate_unit,
          minimumPax: row.minimum_pax,
          includedPax: row.included_pax,
          includedMinutes: row.included_minutes,
          extraPaxRateMinor: row.extra_pax_rate_minor,
          extraHourRateMinor: row.extra_hour_rate_minor,
        },
        serviceTerms: {
          maximumPax: row.maximum_pax,
          maximumMinutes: row.maximum_minutes,
        },
      },
    ]),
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
    .where(publiclyVisibleOrganizer("organizers"));

  return (lock ? query.forShare() : query).executeTakeFirst();
}
