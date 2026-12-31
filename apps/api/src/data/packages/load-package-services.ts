import type { Database } from "../catalog/catalog-types.js";

/** Ordered package terms with their service display and pricing fields. */
export function loadPackageServices(
  db: Database,
  packageVersionIds: readonly string[],
) {
  if (!packageVersionIds.length) return Promise.resolve([]);

  return (
    db
      .selectFrom("package_version_services as ps")
      .innerJoin("services as s", (join) =>
        join
          .onRef("s.id", "=", "ps.service_id")
          .onRef("s.organizer_id", "=", "ps.organizer_id"),
      )
      .innerJoin("service_versions as v", "v.id", "ps.service_version_id")
      .innerJoin(
        "service_versions as latest",
        "latest.id",
        "s.current_version_id",
      )
      .selectAll("ps")
      // The row and the service versions share column names, so alias the latter.
      .select([
        "v.name",
        "v.addons as service_addons",
        "v.description",
        "s.slug",
        "s.thumbnail_media_id",
        "v.version_no as service_version_no",
        "v.pricing_mode as service_pricing_mode",
        "v.rate_unit as service_rate_unit",
        "v.base_price_minor as service_base_price_minor",
        "v.included_pax as service_included_pax",
        "v.included_minutes as service_included_minutes",
        "v.extra_pax_rate_minor as service_extra_pax_rate_minor",
        "v.extra_hour_rate_minor as service_extra_hour_rate_minor",
        "latest.id as latest_version_id",
        "latest.version_no as latest_version_no",
        "latest.pricing_mode as latest_pricing_mode",
        "latest.rate_unit as latest_rate_unit",
        "latest.base_price_minor as latest_base_price_minor",
        "latest.included_pax as latest_included_pax",
        "latest.included_minutes as latest_included_minutes",
        "latest.extra_pax_rate_minor as latest_extra_pax_rate_minor",
        "latest.extra_hour_rate_minor as latest_extra_hour_rate_minor",
        "latest.addons as latest_addons",
      ])
      .where("ps.package_version_id", "in", [...packageVersionIds])
      .orderBy("ps.sort_order")
      .orderBy("ps.service_id")
      .execute()
  );
}
