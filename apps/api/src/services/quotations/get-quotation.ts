import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { bookingQuotationDto } from "./booking-quotation.js";
import { reconcileBookingCheckouts } from "../booking-payments/fulfill.js";

export async function getQuotationService(
  db: Kysely<DB>,
  id: string,
  actor: string,
) {
  const owned = await db
    .selectFrom("booking_quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .select("b.id")
    .where("q.id", "=", id)
    .where("q.status", "!=", "draft")
    .where("b.submitted_at", "is not", null)
    .where("b.customer_id", "=", actor)
    .executeTakeFirst();

  if (owned) await reconcileBookingCheckouts(db, owned.id);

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
