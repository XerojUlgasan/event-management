import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { selectSubmittedBookings } from "../booking-requests/select-submitted-bookings.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

export const lockBookingRequestData = (trx: Transaction<DB>, id: string) =>
  selectSubmittedBookings(trx)
    .where("id", "=", id)
    .where(hasBookingSubmissionSource("booking_requests", "manual"))
    .forUpdate()
    .executeTakeFirst();
