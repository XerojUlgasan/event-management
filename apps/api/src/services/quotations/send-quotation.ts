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
  hasActiveQuotationManager,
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

      if (!(await hasActiveQuotationManager(trx, booking.organizer_id, actor)))
        return serviceError("Organizer management access required", 403);

      const audit = await findQuoteSendAuditData(trx, input.requestId);

      if (audit) {
        if (
          audit.action === "quotation.sent" &&
          audit.entity_type === "quotation" &&
          audit.organizer_id === booking.organizer_id &&
          audit.actor_id === actor &&
          audit.metadata &&
          typeof audit.metadata === "object" &&
          "requestDigest" in audit.metadata &&
          audit.metadata.requestDigest === requestDigest &&
          "bookingRequestId" in audit.metadata &&
          audit.metadata.bookingRequestId === bookingId &&
          "eventDayId" in audit.metadata &&
          audit.metadata.eventDayId === input.eventDayId
        ) {
          const prior = await findQuoteData(trx, audit.entity_id);

          if (
            prior &&
            prior.booking_request_id === bookingId &&
            prior.event_day_id === input.eventDayId
          )
            return quotationDto(prior);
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

      const { id: quotationId, version } = await writeDraft(
        trx,
        basis,
        actor,
        input,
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
        .where("id", "=", quotationId)
        .where("status", "=", "draft")
        .executeTakeFirst();
      const conversationId = await createQuotationMessageData(
        trx,
        bookingId,
        actor,
        quotationId,
      );

      if (!conversationId) throw new MissingConversation();

      await createAuditEventData(trx, {
        id: input.requestId,
        organizer_id: booking.organizer_id,
        actor_id: actor,
        action: "quotation.sent",
        entity_type: "quotation",
        entity_id: quotationId,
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
        quotationId,
        {
          type: "quotation_sent",
          payload: {
            bookingRequestId: bookingId,
            eventDayId: input.eventDayId,
            quotationId,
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

      const sent = await findQuoteData(trx, quotationId);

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
      error.constraint === "audit_events_pkey"
    )
      return serviceError(
        "Quotation send request ID has already been used",
        409,
      );

    throw error;
  }
}
