import { pinnedCatalog } from "../catalog/catalog-version.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export function resolveBookingPackageData(
  db: Database,
  booking: { id: string; organizer_id: string },
  eventDayId: string,
) {
  return db
    .selectFrom("event_days as day")
    .innerJoin(
      "event_days_package as selection",
      "selection.event_day_id",
      "day.id",
    )
    .innerJoin(pinnedCatalog("packages", "package"), "package.version_id", "selection.package_version_id")
    .selectAll("package")
    .where("day.id", "=", eventDayId)
    .where("day.booking_request_id", "=", booking.id)
    .where("package.organizer_id", "=", booking.organizer_id)
    .where((eb) =>
      eb.or([
        eb("package.package_type", "=", "catalog"),
        eb("package.custom_for_booking_request_id", "=", booking.id),
      ]),
    )
    .executeTakeFirst();
}
