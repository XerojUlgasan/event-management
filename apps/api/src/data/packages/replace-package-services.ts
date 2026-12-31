import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { PackageServiceInput } from "@event-management/contracts/catalog-service-terms";

export async function insertPackageVersionServices(
  trx: Transaction<DB>,
  organizerId: string,
  packageId: string,
  packageVersionId: string,
  rows: PackageServiceInput[],
) {
  if (!rows.length) return;

  const services = await trx
    .selectFrom("services")
    .select("id")
    .where("organizer_id", "=", organizerId)
    .where("id", "in", rows.map(({ serviceId }) => serviceId))
    .where("deleted_at", "is", null)
    .orderBy("id")
    .forShare()
    .execute();

  if (services.length !== rows.length)
    throw new Error("Unavailable service in package version");

  await trx
    .insertInto("package_version_services")
    .values(
      rows.map((row) => ({
        organizer_id: organizerId,
        package_id: packageId,
        package_version_id: packageVersionId,
        service_id: row.serviceId,
        service_version_id: row.serviceVersionId,
        add_price_minor: row.addPriceMinor ?? 0,
        use_standalone_config: row.useStandaloneConfig,
        pricing_mode: row.pricingMode,
        rate_unit: row.rateUnit,
        base_price_minor: row.basePriceMinor,
        included_pax: row.includedPax,
        included_minutes: row.includedMinutes,
        allow_extra_guests: row.allowExtraGuests,
        extra_pax_rate_minor: row.extraPaxRateMinor,
        allow_extra_hours: row.allowExtraHours,
        extra_hour_rate_minor: row.extraHourRateMinor,
        sort_order: row.sortOrder,
      })),
    )
    .execute();
}
