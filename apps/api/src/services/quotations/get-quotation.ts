import type { Kysely } from "kysely";
import { findQuoteData } from "../../data/quotations/find-quotation.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { quotationDto } from "./review-quotation.js";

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
      const row = await findQuoteData(trx, id);

      if (!row || row.status === "draft" || !row.sent_at)
        return serviceError("Quotation not found", 404);

      const booking = await trx
        .selectFrom("booking_requests")
        .select("customer_id")
        .where("id", "=", row.booking_request_id)
        .where("submitted_at", "is not", null)
        .executeTakeFirst();

      if (!booking || booking.customer_id !== actor)
        return serviceError("Quotation not found", 404);

      return quotationDto(row);
    });
}
