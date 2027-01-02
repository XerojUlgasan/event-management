import type { Database } from "./quotation-revision.js";

// Every verified payment on the booking, whichever version it was made for.
export function listBookingReceiptsData(db: Database, bookingId: string) {
  return db
    .selectFrom("booking_payments")
    .select(["id", "booking_quotation_id", "amount_minor", "review_reason"])
    .where("booking_request_id", "=", bookingId)
    .where("status", "=", "paid")
    .orderBy("paid_at")
    .orderBy("id")
    .execute();
}

// Payments on this booking already applied as credit to a quotation.
export function listAppliedPaymentCreditsData(db: Database, bookingId: string) {
  return db
    .selectFrom("booking_quotation_credits")
    .select("booking_payment_id")
    .where("booking_request_id", "=", bookingId)
    .execute();
}

export function listQuotationCreditsData(db: Database, quotationId: string) {
  return db
    .selectFrom("booking_quotation_credits")
    .select(["booking_payment_id", "amount_minor"])
    .where("booking_quotation_id", "=", quotationId)
    .execute();
}
