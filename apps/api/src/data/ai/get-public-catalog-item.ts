import {
  publicCatalogPackages,
  publicCatalogServices,
} from "./public-catalog-queries.js";
import type { Database } from "../catalog/catalog-types.js";

export async function getPublicCatalogItemData(
  db: Database,
  input: { catalogType: "package" | "service"; id: string },
  organizerId?: string,
) {
  if (input.catalogType === "package") {
    const row = await publicCatalogPackages(db, organizerId)
      .leftJoin("venues as venue", "venue.id", "packages.venue_id")
      .select([
        "packages.id",
        "packages.name",
        "packages.slug",
        "packages.description",
        "packages.thumbnail_media_id",
        "packages.updated_at",
        "packages.price",
        "packages.max_guests",
        "packages.event_type",
        "packages.duration_minutes",
        "packages.default_down_payment_minor",
        "packages.venue_id",
        "packages.venue_is_optional",
        "packages.contents",
        "packages.addons",
        "venue.name as venue_name",
      ])
      .where("packages.id", "=", input.id)
      .executeTakeFirst();

    return row ? { type: "package" as const, ...row } : null;
  }

  const row = await publicCatalogServices(db, organizerId)
    .select([
      "id",
      "name",
      "slug",
      "description",
      "thumbnail_media_id",
      "updated_at",
      "pricing_mode",
      "minimum_pax",
      "rate_unit",
      "base_price_minor",
      "included_pax",
      "included_minutes",
      "extra_pax_rate_minor",
      "extra_hour_rate_minor",
      "maximum_pax",
      "maximum_minutes",
      "category",
      "provider_type",
      "available_quantity",
      "available_unit",
      "minimum_lead_days",
    ])
    .where("id", "=", input.id)
    .executeTakeFirst();

  return row ? { type: "service" as const, ...row } : null;
}

export async function listPublicLinkedPackageIdsData(
  db: Database,
  ids: string[],
  organizerId?: string,
) {
  if (!ids.length) return new Set<string>();

  const rows = await publicCatalogPackages(db, organizerId)
    .select("id")
    .where("id", "in", ids)
    .execute();

  return new Set(rows.map((row) => row.id));
}

export async function listPublicLinkedServiceIdsData(
  db: Database,
  ids: string[],
  organizerId: string,
) {
  if (!ids.length) return new Set<string>();

  const rows = await publicCatalogServices(db, organizerId)
    .select("id")
    .where("id", "in", ids)
    .execute();

  return new Set(rows.map((row) => row.id));
}

export async function listPublicServiceNamesData(
  db: Database,
  ids: string[],
  organizerId?: string,
) {
  if (!ids.length)
    return new Map<
      string,
      {
        name: string;
        includedPax: number | null;
        includedMinutes: number | null;
      }
    >();

  const rows = await publicCatalogServices(db, organizerId)
    .select(["id", "name", "pricing_mode", "included_pax", "included_minutes"])
    .where("id", "in", ids)
    .execute();

  return new Map(
    rows.map((row) => [
      row.id.toLowerCase(),
      {
        name: row.name,
        includedPax:
          row.pricing_mode === "base_excess" ? row.included_pax : null,
        includedMinutes:
          row.pricing_mode === "base_excess" ? row.included_minutes : null,
      },
    ]),
  );
}
