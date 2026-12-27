import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { PackageServiceRow } from "@event-management/contracts/catalog-service-terms";

export async function insertPackageVersionServices(
  trx: Transaction<DB>,
  organizerId: string,
  packageId: string,
  packageVersionId: string,
  rows: PackageServiceRow[],
) {
  if (!rows.length) return;

  const services = await trx
    .selectFrom("services")
    .select(["id", "current_version_id"])
    .where("organizer_id", "=", organizerId)
    .where("id", "in", rows.map(({ serviceId }) => serviceId))
    .where("deleted_at", "is", null)
    .orderBy("id")
    .forShare()
    .execute();

  const versionIds = new Map(services.map(({ id, current_version_id }) => [id, current_version_id]));

  if (versionIds.size !== rows.length)
    throw new Error("Unavailable service in package version");

  await trx
    .insertInto("package_version_services")
    .values(
      rows.map((row) => ({
        organizer_id: organizerId,
        package_id: packageId,
        package_version_id: packageVersionId,
        service_id: row.serviceId,
        service_version_id: versionIds.get(row.serviceId)!,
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
