import type { Selectable } from "kysely";
import {
  listAppliedPaymentCreditsData,
  listBookingReceiptsData,
  listQuotationCreditsData,
} from "../../data/quotations/booking-payments.js";
import type { Database } from "../../data/quotations/quotation-revision.js";
import type { BookingQuotations } from "../../db/types.js";

export const sumMinor = (rows: readonly { amount_minor: string | number }[]) =>
  rows.reduce((total, row) => total + Number(row.amount_minor), 0);

export async function quotationMoney(
  db: Database,
  header: Pick<
    Selectable<BookingQuotations>,
    "id" | "booking_request_id" | "down_payment_minor" | "down_payment_required"
  >,
  totalMinor: number,
) {
  const receipts = await listBookingReceiptsData(db, header.booking_request_id);
  const appliedCreditMinor = sumMinor(
    await listQuotationCreditsData(db, header.id),
  );

  const creditedPayments = new Set(
    (await listAppliedPaymentCreditsData(db, header.booking_request_id)).map(
      (row) => row.booking_payment_id,
    ),
  );

  // A payment held for review never counts toward the version it was made for.
  const paidMinor = sumMinor(
    receipts.filter(
      (row) => row.booking_quotation_id === header.id && !row.review_reason,
    ),
  );

  const depositMinor = Number(header.down_payment_minor ?? 0);
  const coveredMinor = appliedCreditMinor + paidMinor;

  return {
    appliedCreditMinor,
    paidMinor,
    dueMinor: header.down_payment_required
      ? Math.max(0, depositMinor - coveredMinor)
      : 0,
    balanceMinor: Math.max(
      0,
      totalMinor - Math.max(depositMinor, coveredMinor),
    ),
    excessMinor: Math.max(0, coveredMinor - totalMinor),
    unappliedMinor: Math.max(0, sumMinor(receipts) - coveredMinor),
    // Paid for this version after its venue was gone, and not yet applied as
    // credit on a newer quotation.
    venueUnavailableMinor: sumMinor(
      receipts.filter(
        (row) =>
          row.booking_quotation_id === header.id &&
          row.review_reason === "venue_unavailable" &&
          !creditedPayments.has(row.id),
      ),
    ),
  };
}
