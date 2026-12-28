import type { Database } from "../catalog/catalog-types.js";

/** Ordered package terms with their service display and pricing fields. */
export function loadPackageServices(
  db: Database,
  packageVersionIds: readonly string[],
) {
  if (!packageVersionIds.length) return Promise.resolve([]);

  return db
    .selectFrom("package_version_services as ps")
    .innerJoin("services as s", (join) =>
      join
        .onRef("s.id", "=", "ps.service_id")
        .onRef("s.organizer_id", "=", "ps.organizer_id"),
    )
    .innerJoin("service_versions as v", "v.id", "ps.service_version_id")
    .selectAll("ps")
    .select([
      "v.name",
      "v.description",
      "s.slug",
      "s.thumbnail_media_id",
      "v.pricing_mode",
      "v.base_price_minor",
      "v.included_pax as service_included_pax",
      "v.included_minutes as service_included_minutes",
      "v.extra_pax_rate_minor as service_extra_pax_rate_minor",
      "v.extra_hour_rate_minor as service_extra_hour_rate_minor",
      "v.maximum_pax",
      "v.maximum_minutes",
      "v.minimum_pax",
      "v.rate_unit",
    ])
    .where("ps.package_version_id", "in", [...packageVersionIds])
    .orderBy("ps.sort_order")
    .orderBy("ps.service_id")
    .execute();
}
