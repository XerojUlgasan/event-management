import { randomUUID } from "node:crypto";
import type { SaveQuotationDraftInput } from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { dailyBasis, validateBasis, writeDraft } from "./daily-quotation.js";
import { draftItem } from "./prepare-quotation.js";

export async function saveInquiryQuotationDraft(
  db: Kysely<DB>,
  bookingId: string,
  organizerId: string,
  actor: string,
  input: SaveQuotationDraftInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .where("organizer_id", "=", organizerId)
      .where("submitted_at", "is not", null)
      .forUpdate()
      .executeTakeFirst();
    if (!booking) return serviceError("Inquiry not found", 404);
    const basis = await dailyBasis(trx, bookingId, input.eventDayId, true);
    if (!basis) return serviceError("Event day not found", 404);
    const error = validateBasis(basis, input);
    if (error) return error;
    const id = randomUUID();
    await writeDraft(trx, basis, actor, input, id);
    const rows = await trx
      .selectFrom("event_days_quotations_items")
      .selectAll()
      .where("quotation_id", "=", id)
      .orderBy("sort_order")
      .orderBy("id")
      .execute();
    return {
      draft: {
        eventDayId: input.eventDayId,
        revision: id,
        terms: input.terms,
        revisionReason: input.revisionReason,
        items: rows.map(draftItem),
      },
    };
  });
}
