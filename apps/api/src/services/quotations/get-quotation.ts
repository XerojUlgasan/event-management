import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { bookingQuotationDto } from "./booking-quotation.js";

export async function getQuotationService(
  db: Kysely<DB>,
  id: string,
  actor: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const quotation = await bookingQuotationDto(trx, id);

      if (!quotation) return serviceError("Quotation not found", 404);

      const booking = await trx
        .selectFrom("booking_requests")
        .select("customer_id")
        .where("id", "=", quotation.bookingRequestId)
        .where("submitted_at", "is not", null)
        .executeTakeFirst();

      if (!booking || booking.customer_id !== actor)
        return serviceError("Quotation not found", 404);

      return quotation;
    });
}
