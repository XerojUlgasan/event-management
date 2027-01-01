import { sql, type Selectable } from "kysely";
import type { DB } from "../../db/types.js";
import type { VenuePin } from "@event-management/contracts/organizer-catalog";
import { venuePinCoordinates } from "../venues/venue-point.js";

const catalogVersions = {
  packages: {
    versions: "package_versions",
    foreignKey: "package_id",
    columns: [
      "addons",
      "contents",
      "default_down_payment_minor",
      "description",
      "duration_minutes",
      "event_type",
      "max_guests",
      "name",
      "price",
      "published_at",
      "venue_id",
      "venue_is_optional",
      "venue_version_id",
      "version_no",
    ],
  },
  services: {
    versions: "service_versions",
    foreignKey: "service_id",
    columns: [
      "contents",
      "addons",
      "available_quantity",
      "available_unit",
      "base_price_minor",
      "category",
      "description",
      "event_type",
      "extra_hour_rate_minor",
      "extra_pax_rate_minor",
      "included_minutes",
      "included_pax",
      "minimum_lead_days",
      "name",
      "pricing_mode",
      "provider_type",
      "published_at",
      "rate_unit",
      "version_no",
    ],
  },
  venues: {
    versions: "venue_versions",
    foreignKey: "venue_id",
    columns: [
      "cleanup_minutes",
      "description",
      "fixed_price_pesos",
      "house_rules",
      "included_minutes",
      "location",
      "max_guests",
      "name",
      "overtime_rate_minor",
      "published_at",
      "setup_minutes",
      "version_no",
    ],
  },
} as const;

type CatalogTable = keyof typeof catalogVersions;

type CatalogVersions = typeof catalogVersions;

type VersionTable<T extends CatalogTable> = CatalogVersions[T]["versions"];

export type CatalogItem<T extends CatalogTable> = Selectable<DB[T]> &
  Omit<
    Selectable<DB[VersionTable<T>]>,
    | "id"
    | "organizer_id"
    | "created_at"
    | "location_point"
    | CatalogVersions[T]["foreignKey"]
  > & { version_id: string } & (T extends "venues"
    ? { location_pin: VenuePin | null }
    : object);

function catalogVersionsSelection<T extends CatalogTable>(
  table: T,
  current: boolean,
) {
  const { columns, versions, foreignKey } = catalogVersions[table];

  return sql<CatalogItem<T>>`(
    select item.*, version.id as version_id,
      ${sql.join(columns.map((column) => sql.ref("version." + column)))}
      ${table === "venues" ? sql`, ${venuePinCoordinates("version.location_point")} as location_pin` : sql``}
    from ${sql.table(table)} as item
    join ${sql.table(versions)} as version
      on version.${sql.id(foreignKey)} = item.id
      and version.organizer_id = item.organizer_id
    ${
      current
        ? sql`where version.id = item.current_version_id
          ${table === "venues" ? sql`` : sql`and item.deleted_at is null`}`
        : sql``
    }
  )`;
}

/** Current catalog listings, excluding soft-deleted identities. */
export function currentCatalog<T extends CatalogTable, A extends string>(
  table: T,
  alias: A,
) {
  return catalogVersionsSelection(table, true).as(alias);
}

/** All versions for explicit version-ID joins by historical readers. */
export function pinnedCatalog<T extends CatalogTable, A extends string>(
  table: T,
  alias: A,
) {
  return catalogVersionsSelection(table, false).as(alias);
}
