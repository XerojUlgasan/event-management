import { sql, type Transaction } from "kysely";
import { nextQuoteRevision } from "./quotation-revision.js";
import type { DB } from "../../db/types.js";

function outdateSentQuotations(trx: Transaction<DB>) {
  return trx
    .updateTable("booking_quotations")
    .set({
      status: "outdated",
      expired_at: sql<Date>`clock_timestamp()`,
      updated_at: nextQuoteRevision,
    })
    .where("status", "=", "sent");
}

export async function outdateBookingQuotationData(
  trx: Transaction<DB>,
  bookingId: string,
) {
  await outdateSentQuotations(trx)
    .where("booking_request_id", "=", bookingId)
    .execute();
}

export async function outdateEventDayQuotationData(
  trx: Transaction<DB>,
  eventDayId: string,
) {
  const drafts = trx
    .selectFrom("booking_quotations")
    .select("id")
    .where("status", "=", "draft");

  await trx
    .deleteFrom("event_days_quotations")
    .where("event_day_id", "=", eventDayId)
    .where("booking_quotation_id", "in", drafts)
    .execute();

  const quotations = trx
    .selectFrom("event_days_quotations")
    .select("booking_quotation_id")
    .where("event_day_id", "=", eventDayId);

  await outdateSentQuotations(trx).where("id", "in", quotations).execute();
}
