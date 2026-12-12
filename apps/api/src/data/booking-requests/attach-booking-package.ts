import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { nextBookingRevision } from "./booking-revision.js";

export const attachBookingPackageData = (
  db: Transaction<DB>,
  id: string,
  packageId: string,
) =>
  db
    .updateTable("booking_requests")
    .set({
      package_id: packageId,
      updated_at: nextBookingRevision,
    })
    .where("id", "=", id)
    .execute();
