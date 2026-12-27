import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { PackageServiceRow } from "@event-management/contracts/catalog-service-terms";

export async function replacePackageServices(
  trx: Transaction<DB>,
  organizerId: string,
  packageId: string,
  rows: PackageServiceRow[],
) {
  await trx
    .deleteFrom("package_services")
    .where("package_id", "=", packageId)
    .execute();
  if (rows.length)
    await trx
      .insertInto("package_services")
      .values(
        rows.map((row) => ({
          organizer_id: organizerId,
          package_id: packageId,
          service_id: row.serviceId,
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
