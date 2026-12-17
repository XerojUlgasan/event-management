import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { bookingRequestDtos } from "./booking-request-response.js";

export async function getBookingRequestService(
  db: Kysely<DB>,
  id: string,
  customerId?: string,
  organizerId?: string,
  storefrontOnly = false,
) {
  async function read(reader: Kysely<DB>) {
    const row = await findBookingRequestData(
      reader,
      id,
      customerId,
      organizerId,
      storefrontOnly,
    );

    return row
      ? (
          await bookingRequestDtos(
            reader,
            [row],
            !customerId && !storefrontOnly,
          )
        )[0]!
      : null;
  }

  return db.isTransaction
    ? read(db)
    : db
        .transaction()
        .setIsolationLevel("repeatable read")
        .setAccessMode("read only")
        .execute(read);
}
