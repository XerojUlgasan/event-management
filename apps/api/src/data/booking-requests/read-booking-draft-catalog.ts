import { loadPackageServices } from "../packages/load-package-services.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { pinnedCatalog } from "../catalog/catalog-version.js";

type SelectedVersions = {
  packageId: string | null;
  packageVersionId: string | null;
  venueId: string | null;
  venueVersionId: string | null;
  services: { serviceId: string; serviceVersionId: string }[];
};

export async function readBookingDayCatalog(
  trx: Transaction<DB>,
  organizerId: string,
  days: Array<{
    packageId?: string | null;
    venueId?: string | null;
    services?: Array<{ serviceId: string }>;
  }>,
  lock: boolean,
  selected?: SelectedVersions,
) {
  const packageIds = [
    ...new Set(days.flatMap((day) => (day.packageId ? [day.packageId] : []))),
  ].sort();

  const serviceIds = [
    ...new Set(
      days.flatMap(
        (day) => day.services?.map((service) => service.serviceId) ?? [],
      ),
    ),
  ].sort();

  const packageQuery = trx
    .selectFrom(pinnedCatalog("packages", "packages"))
    .where("organizer_id", "=", organizerId)
    .where((eb) =>
      eb.or([
        eb.and([
          eb("package_type", "=", "catalog"),
          eb("published_at", "is not", null),
          eb("archived_at", "is", null),
          eb("deleted_at", "is", null),
          eb("version_id", "=", eb.ref("current_version_id")),
          eb(
            "id",
            "!=",
            selected?.packageId ?? "00000000-0000-0000-0000-000000000000",
          ),
        ]),
        eb(
          "version_id",
          "=",
          selected?.packageVersionId ?? "00000000-0000-0000-0000-000000000000",
        ),
      ]),
    )
    .select([
      "id",
      "name",
      "version_id",
      "venue_version_id",
      "price",
      "max_guests",
      "duration_minutes",
      "addons",
      "venue_id",
      "contents",
    ])
    .select(utcTimestampSql("updated_at").as("revision"))
    .where("id", "in", packageIds)
    .orderBy("id");

  const packages = packageIds.length
    ? await (lock ? packageQuery.forUpdate() : packageQuery).execute()
    : [];

  const options = packages.length
    ? (
        await sql<{
          package_version_id: string;
          venue_id: string;
          venue_version_id: string;
        }>`select package_version_id, venue_id, venue_version_id from package_version_venues where organizer_id = ${organizerId}::uuid and package_version_id in (${sql.join(packages.map((p) => sql`${p.version_id}::uuid`))}) order by sort_order`.execute(
          trx,
        )
      ).rows
    : [];

  const venueIds = [
    ...new Set([
      ...days.flatMap((day) => (day.venueId ? [day.venueId] : [])),
      ...options.map((option) => option.venue_id),
    ]),
  ].sort();

  const venueQuery = trx
    .selectFrom(pinnedCatalog("venues", "venues"))
    .where("organizer_id", "=", organizerId)
    .where((eb) =>
      eb.or([
        eb.and([
          eb("published_at", "is not", null),
          eb("archived_at", "is", null),
          eb("version_id", "=", eb.ref("current_version_id")),
          eb(
            "id",
            "!=",
            selected?.venueId ?? "00000000-0000-0000-0000-000000000000",
          ),
        ]),
        eb(
          "version_id",
          "=",
          selected?.venueVersionId ?? "00000000-0000-0000-0000-000000000000",
        ),
      ]),
    )
    .select([
      "id",
      "version_id",
      "name",
      "location",
      "included_minutes",
      "max_guests",
    ])
    .select(utcTimestampSql("updated_at").as("revision"))
    .where("id", "in", venueIds)
    .orderBy("id");

  const venues = venueIds.length
    ? await (lock ? venueQuery.forUpdate() : venueQuery).execute()
    : [];
  const services = await readPublishedBookingServices(
    trx,
    organizerId,
    serviceIds,
    lock,
    selected?.services,
  );

  const packageServices = await loadPackageServices(
    trx,
    packages.map((pkg) => pkg.version_id),
  );

  const includedAddons = packages.length
    ? (
        await sql<{
          package_version_id: string;
          service_id: string;
          addons: unknown;
        }>`select ps.package_version_id, ps.service_id, sv.addons from package_version_services ps join service_versions sv on sv.id = ps.service_version_id where ps.organizer_id = ${organizerId}::uuid and ps.package_version_id in (${sql.join(packages.map((p) => sql`${p.version_id}::uuid`))})`.execute(
          trx,
        )
      ).rows
    : [];

  return {
    includedAddons,
    packageServices,
    packageVenues: options,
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
  selected: SelectedVersions["services"] = [],
) {
  let serviceQuery = trx
    .selectFrom(pinnedCatalog("services", "services"))
    .where("organizer_id", "=", organizerId)
    .where((eb) =>
      eb.or([
        eb.and([
          eb("published_at", "is not", null),
          eb("archived_at", "is", null),
          eb("deleted_at", "is", null),
          eb("version_id", "=", eb.ref("current_version_id")),
          eb(
            "id",
            "not in",
            selected.length
              ? selected.map(({ serviceId }) => serviceId)
              : ["00000000-0000-0000-0000-000000000000"],
          ),
        ]),
        eb(
          "version_id",
          "in",
          selected.length
            ? selected.map(({ serviceVersionId }) => serviceVersionId)
            : ["00000000-0000-0000-0000-000000000000"],
        ),
      ]),
    )
    .select([
      "id",
      "name",
      "version_id",
      "updated_at",
      "pricing_mode",
      "base_price_minor",
      "rate_unit",
      "included_pax",
      "included_minutes",
      "extra_pax_rate_minor",
      "extra_hour_rate_minor",
      sql<unknown>`addons`.as("addons"),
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
          includedPax: row.included_pax,
          includedMinutes: row.included_minutes,
          extraPaxRateMinor: row.extra_pax_rate_minor,
          extraHourRateMinor: row.extra_hour_rate_minor,
        },
      },
    ]),
  );
}
