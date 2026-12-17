import { createHash } from "node:crypto";
import type { SendQuotationInput } from "@event-management/contracts/quotations";
import type { Kysely } from "kysely";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { createQuotationMessageData } from "../../data/messages/create-quotation-message.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import {
  findQuoteData,
  findQuoteSendAuditData,
} from "../../data/quotations/find-quotation.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import {
  dailyBasis,
  validateBasis,
  validateSendItems,
  writeDraft,
} from "./daily-quotation.js";
import { quotationDto } from "./review-quotation.js";

class MissingConversation extends Error {}

export async function sendQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  actor: string,
  input: SendQuotationInput,
) {
  const requestDigest = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
  try {
    return await db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom("booking_requests")
        .selectAll()
        .where("id", "=", bookingId)
        .where("submitted_at", "is not", null)
        .forUpdate()
        .executeTakeFirst();
      if (!booking) return serviceError("Booking request not found", 404);
      const existing = await trx
        .selectFrom("event_days_quotations as q")
        .innerJoin("event_days as d", "d.id", "q.event_day_id")
        .select(["q.id", "q.created_by", "q.status", "d.booking_request_id"])
        .where("q.id", "=", input.requestId)
        .executeTakeFirst();
      if (existing) {
        if (
          existing.booking_request_id === bookingId &&
          existing.created_by === actor &&
          existing.status !== "draft"
        ) {
          const audit = await findQuoteSendAuditData(
            trx,
            existing.id,
            booking.organizer_id,
          );
          if (
            audit?.metadata &&
            typeof audit.metadata === "object" &&
            "requestDigest" in audit.metadata &&
            audit.metadata.requestDigest === requestDigest
          ) {
            const prior = await findQuoteData(trx, existing.id);
            if (prior) return quotationDto(prior);
          }
        }
        return serviceError(
          "Quotation send request ID has already been used",
          409,
        );
      }
      const basis = await dailyBasis(trx, bookingId, input.eventDayId, true);
      if (!basis) return serviceError("Event day not found", 404);
      const error = validateBasis(basis, input);
      if (error) return error;
      if (!booking.customer_id)
        return serviceError(
          "Customer account is required for quotation delivery",
          409,
        );
      if (
        (basis.offer && !input.revisionReason) ||
        (!basis.offer && input.revisionReason)
      )
        return serviceError(
          "Revision reason must match the current offer",
          400,
        );
      const invalid = validateSendItems(input.items);
      if (invalid) return serviceError(invalid, 400);
      const pending = basis.offer
        ? await trx
            .selectFrom("event_days_quotation_reviews")
            .select("id")
            .where("quotation_id", "=", basis.offer.id)
            .where("status", "=", "pending")
            .orderBy("id")
            .execute()
        : [];
      const ids = pending.map((row) => row.id).sort();
      if (
        JSON.stringify(ids) !==
        JSON.stringify([...input.expectedPendingReviewIds].sort())
      )
        return serviceError(
          "The quotation reviews changed. Refresh before sending",
          409,
        );
      const version = await writeDraft(
        trx,
        basis,
        actor,
        input,
        input.requestId,
      );
      const now = new Date();
      if (basis.offer)
        await trx
          .updateTable("event_days_quotations")
          .set({ status: "superseded", superseded_at: now, updated_at: now })
          .where("id", "=", basis.offer.id)
          .where("status", "=", "sent")
          .executeTakeFirst();
      await trx
        .updateTable("event_days_quotations")
        .set({ status: "sent", sent_at: now, updated_at: now })
        .where("id", "=", input.requestId)
        .where("status", "=", "draft")
        .executeTakeFirst();
      const conversationId = await createQuotationMessageData(
        trx,
        bookingId,
        actor,
        input.requestId,
      );
      if (!conversationId) throw new MissingConversation();
      await createAuditEventData(trx, {
        organizer_id: booking.organizer_id,
        actor_id: actor,
        action: "quotation.sent",
        entity_type: "quotation",
        entity_id: input.requestId,
        metadata: JSON.stringify({
          bookingRequestId: bookingId,
          eventDayId: input.eventDayId,
          version,
          previousQuotationId: basis.offer?.id ?? null,
          revisionReason: input.revisionReason,
          requestDigest,
        }),
      });
      await createNotificationData(
        trx,
        { userId: booking.customer_id, organizerId: booking.organizer_id },
        input.requestId,
        {
          type: "quotation_sent",
          payload: {
            bookingRequestId: bookingId,
            eventDayId: input.eventDayId,
            quotationId: input.requestId,
            conversationId,
            version,
          },
        },
      );
      if (ids.length)
        await trx
          .updateTable("event_days_quotation_reviews")
          .set({ status: "revised", reviewed_by: actor, reviewed_at: now })
          .where("id", "in", ids)
          .where("quotation_id", "=", basis.offer!.id)
          .where("status", "=", "pending")
          .execute();
      const sent = await findQuoteData(trx, input.requestId);
      if (!sent) throw new Error("Saved quotation could not be read");
      return quotationDto(sent);
    });
  } catch (error) {
    if (error instanceof MissingConversation)
      return serviceError("Linked conversation not found", 409);
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "23505" &&
      "constraint" in error &&
      error.constraint === "event_days_quotations_pkey"
    )
      return serviceError(
        "Quotation send request ID has already been used",
        409,
      );
    throw error;
  }
}
