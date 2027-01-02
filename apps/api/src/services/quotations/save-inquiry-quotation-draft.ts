import type { SaveQuotationDraftInput } from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import {
  dailyBasis,
  hasActiveQuotationManager,
  validateBasis,
  writeDraft,
} from "./daily-quotation.js";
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

    if (!(await hasActiveQuotationManager(trx, organizerId, actor)))
      return serviceError("Organizer management access required", 403);

    const basis = await dailyBasis(trx, bookingId, input.eventDayId, true);

    if (!basis) return serviceError("Event day not found", 404);

    const error = validateBasis(basis, input);

    if (error) return error;

    const saved = await writeDraft(trx, basis, actor, input);
    const rows = await trx
      .selectFrom("event_days_quotations_items")
      .selectAll()
      .where("quotation_id", "=", saved.id)
      .orderBy("sort_order")
      .orderBy("id")
      .execute();

    return {
      draft: {
        eventDayId: input.eventDayId,
        revision: saved.revision,
        reviewedAt: input.reviewed
          ? ((
              await trx
                .selectFrom("event_days_quotations")
                .select("reviewed_at")
                .where("id", "=", saved.id)
                .executeTakeFirstOrThrow()
            ).reviewed_at?.toISOString() ?? null)
          : null,
        revisionReason: input.revisionReason,
        items: rows.map(draftItem),
        adjustmentOrigins: saved.adjustmentOrigins,
        adjustmentInputIds: saved.adjustmentInputIds,
      },
    };
  });
}
