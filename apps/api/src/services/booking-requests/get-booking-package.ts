import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { findCustomPackageData } from "../../data/booking-requests/find-custom-package.js";
import { packageDto } from "../packages/package-response.js";

export async function getBookingPackageService(
  db: Kysely<DB>,
  id: string,
  eventDayId: string,
  customerId: string | undefined,
  organizerId?: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      const booking = await findBookingRequestData(
        trx,
        id,
        customerId,
        organizerId,
      );

      if (!booking) return null;

      const day = await trx
        .selectFrom("event_days")
        .select("id")
        .where("id", "=", eventDayId)
        .where("booking_request_id", "=", booking.id)
        .executeTakeFirst();

      if (!day) return null;

      const pkg = await resolveBookingPackageData(trx, booking, eventDayId);
      const selected = {
        package: pkg
          ? await packageDto(trx, pkg, {
              resolveReferences: true,
              serviceVersions: customerId === undefined,
            })
          : null,
        bookingUpdatedAt: booking.revision,
      };

      if (customerId !== undefined) return { selected, customPackage: null };

      const custom = await findCustomPackageData(trx, booking.id);

      return {
        selected,
        customPackage: custom
          ? await packageDto(trx, custom, {
              resolveReferences: true,
              serviceVersions: true,
            })
          : null,
      };
    });
}
