import type { Database } from "../catalog/catalog-types.js";

/** Ordered package terms with their service display and pricing fields. */
export function loadPackageServices(
  db: Database,
  packageIds: readonly string[],
) {
  if (!packageIds.length) return Promise.resolve([]);
  return db
    .selectFrom("package_services as ps")
    .innerJoin("services as s", (join) =>
      join
        .onRef("s.id", "=", "ps.service_id")
        .onRef("s.organizer_id", "=", "ps.organizer_id"),
    )
    .selectAll("ps")
    .select([
      "s.name",
      "s.slug",
      "s.thumbnail_media_id",
      "s.pricing_mode",
      "s.base_price_minor",
      "s.included_pax as service_included_pax",
      "s.included_minutes as service_included_minutes",
      "s.extra_pax_rate_minor as service_extra_pax_rate_minor",
      "s.extra_hour_rate_minor as service_extra_hour_rate_minor",
      "s.maximum_pax",
      "s.maximum_minutes",
      "s.minimum_pax",
      "s.rate_unit",
    ])
    .where("ps.package_id", "in", [...packageIds])
    .orderBy("ps.sort_order")
    .orderBy("ps.service_id")
    .execute();
}
