import { sql, type Transaction } from "kysely";
import { nextQuoteRevision } from "./quotation-revision.js";
import type { DB } from "../../db/types.js";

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

  await trx
    .updateTable("booking_quotations")
    .set({
      status: "outdated",
      expired_at: sql<Date>`clock_timestamp()`,
      updated_at: nextQuoteRevision,
    })
    .where("status", "=", "sent")
    .where("id", "in", quotations)
    .execute();
}
