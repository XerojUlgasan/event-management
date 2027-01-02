import { sql } from "kysely";
import { createHash } from "node:crypto";
import type { SendQuotationInput } from "@event-management/contracts/quotations";
import { pesosToCentavos } from "@event-management/contracts/money";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { createQuotationMessageData } from "../../data/messages/create-quotation-message.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import {
  findQuoteSendAuditData,
  quotationItemAmount,
} from "../../data/quotations/find-quotation.js";
import { serviceError } from "../../utils/service-result.js";
import {
  dailyBasis,
  draftRevision,
  hasActiveQuotationManager,
  validateSendItems,
  validateQuotationSelection,
} from "./daily-quotation.js";
import { draftItem } from "./prepare-quotation.js";
import { bookingQuotationDto } from "./booking-quotation.js";
import { listBookingReceiptsData } from "../../data/quotations/booking-payments.js";
import { sumMinor } from "../booking-payments/summary.js";

class MissingConversation extends Error {}

function quotationDayChanged(eventDayId: string, message: string) {
  return {
    ...serviceError(message, 409),
    code: "quotation_day_changed" as const,
    resourceId: eventDayId,
  };
}

export async function sendQuotationService(
  db: Kysely<DB>,
  bookingId: string,
  actor: string,
  input: SendQuotationInput,
) {
  const digest = createHash("sha256")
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
        const metadata = audit.metadata as {
          requestDigest?: string;
          bookingRequestId?: string;
        } | null;

        if (
          audit.action === "quotation.sent" &&
          audit.entity_type === "quotation" &&
          audit.organizer_id === booking.organizer_id &&
          audit.actor_id === actor &&
          metadata?.requestDigest === digest &&
          metadata.bookingRequestId === bookingId
        ) {
          const previous = await bookingQuotationDto(trx, audit.entity_id);

          if (previous) return previous;
        }

        return serviceError(
          "Quotation send request ID has already been used",
          409,
        );
      }

      if (!booking.customer_id)
        return serviceError(
          "Customer account is required for quotation delivery",
          409,
        );

      const header = await trx
        .selectFrom("booking_quotations")
        .selectAll()
        .where("booking_request_id", "=", bookingId)
        .where("status", "=", "draft")
        .forUpdate()
        .executeTakeFirst();

      if (!header) return serviceError("Quotation draft not found", 409);

      const active = await trx
        .selectFrom("event_days")
        .select([
          "id",
          "status",
          sql<boolean>`decision_snapshot = public.event_day_decision_scope(id)`.as(
            "confirmed",
          ),
        ])
        .where("booking_request_id", "=", bookingId)
        .where("status", "in", ["requested", "scheduled"])
        .orderBy("id")
        .forUpdate()
        .execute();

      if (
        active.length !== input.days.length ||
        active.some((day) => !input.days.some((d) => d.eventDayId === day.id))
      )
        return {
          ...serviceError("All active event days must be reviewed", 409),
          code: "quotation_days_changed" as const,
        };

      const unconfirmed = active.find(
        (day) => day.status === "requested" && !day.confirmed,
      );

      if (unconfirmed)
        return quotationDayChanged(
          unconfirmed.id,
          "Confirm every requested day before sending the quotation",
        );

      let total = 0n;
      const reviewIds: string[] = [];

      for (const day of input.days) {
        const basis = await dailyBasis(trx, bookingId, day.eventDayId, true);

        if (
          !basis?.draft ||
          basis.draft.booking_quotation_id !== header.id ||
          !basis.draft.reviewed_at ||
          draftRevision(basis.draft.id, basis.draft.revision_timestamp) !==
            day.expectedDraftRevision
        )
          return quotationDayChanged(
            day.eventDayId,
            "Quotation draft changed or is not reviewed",
          );

        if (
          basis.day.workflow_closed_at ||
          ["cancelled", "declined"].includes(basis.day.booking_status) ||
          !["requested", "scheduled"].includes(basis.day.status)
        )
          return quotationDayChanged(
            day.eventDayId,
            "This event day is closed for quotation",
          );

        if (basis.packageServiceTimeBlocker)
          return quotationDayChanged(
            day.eventDayId,
            basis.packageServiceTimeBlocker,
          );

        if (!basis.draftPricingBasis)
          return quotationDayChanged(
            day.eventDayId,
            "The event day or pricing changed. Review the draft again",
          );

        const pending = basis.latestDelivered
          ? await trx
              .selectFrom("event_days_quotation_reviews")
              .select("id")
              .where("quotation_id", "=", basis.latestDelivered.id)
              .where("status", "=", "pending")
              .orderBy("id")
              .execute()
          : [];

        const ids = pending.map((r) => r.id).sort();

        if (
          JSON.stringify(ids) !==
          JSON.stringify([...day.expectedPendingReviewIds].sort())
        )
          return quotationDayChanged(
            day.eventDayId,
            "The quotation reviews changed. Refresh before sending",
          );

        reviewIds.push(...ids);
        const rows = await trx
          .selectFrom("event_days_quotations_items")
          .selectAll()
          .where("quotation_id", "=", basis.draft.id)
          .orderBy("sort_order")
          .orderBy("id")
          .execute();
        const items = rows.map(draftItem);

        const invalid = validateSendItems(items);

        if (invalid) return serviceError(invalid, 400);

        // The old API already reviewed these bundled prices. The legacy
        // revisions prove their selections and catalog terms still match.
        if (basis.draftPricingBasis !== "legacy") {
          const selectionError = validateQuotationSelection(basis, items);

          if (selectionError)
            return quotationDayChanged(day.eventDayId, selectionError.message);
        }

        const comparable = (i: (typeof basis.items)[number]) => [
          i.type,
          i.packageId,
          i.venueId,
          i.serviceId,
          i.name,
          i.description,
          i.fixedPriceMinor,
          i.part,
          i.addonId,
          i.quantity,
          i.unitPriceMinor,
          i.totalHours,
          i.sortOrder,
        ];

        // The move already authorized its selection changes. Treat the prepared
        // replacement as the baseline until a quotation for that day is sent.
        const previousItems =
          basis.latestDelivered?.items ??
          (basis.agreed &&
            (basis.agreed.event_day_id === basis.day.id
              ? basis.agreed.items
              : basis.items));
        const changed =
          previousItems &&
          JSON.stringify(items.map(comparable)) !==
            JSON.stringify(previousItems.map(comparable));

        if (changed && !basis.draft.revision_reason)
          return serviceError(
            "Revision reason is required for changed lines",
            400,
          );

        for (const item of items)
          total +=
            BigInt(quotationItemAmount(item)!) *
            (item.type === "discount" ? -1n : 1n);
      }

      if (total < 0n || total > BigInt(Number.MAX_SAFE_INTEGER))
        return serviceError(
          "Quotation total is outside the supported range",
          400,
        );

      const downPayment =
        input.downPayment === null
          ? null
          : input.downPayment.type === "fixed"
            ? pesosToCentavos(input.downPayment.value)
            : Number(
                (total * BigInt(Math.round(input.downPayment.value * 100)) +
                  5000n) /
                  10000n,
              );

      if (
        downPayment !== null &&
        (!Number.isSafeInteger(downPayment) ||
          downPayment <= 0 ||
          downPayment > Number(total))
      )
        return serviceError(
          "Down payment must be positive and within the quotation total",
          400,
        );

      const receipts =
        input.previousPaymentMinor === undefined
          ? []
          : await listBookingReceiptsData(trx, bookingId);

      if (
        input.previousPaymentMinor !== undefined &&
        sumMinor(receipts) !== input.previousPaymentMinor
      )
        return serviceError(
          "Payments on this booking changed. Refresh before sending",
          409,
        );

      // A removed or replaced day cannot be included in the next version.
      await trx
        .deleteFrom("event_days_quotations")
        .where("booking_quotation_id", "=", header.id)
        .where(
          "event_day_id",
          "not in",
          active.map((day) => day.id),
        )
        .execute();
      const now = new Date();

      // Freeze the applied receipts while the header is still a draft.
      if (receipts.length)
        await trx
          .insertInto("booking_quotation_credits")
          .values(
            receipts.map((receipt) => ({
              booking_request_id: bookingId,
              booking_quotation_id: header.id,
              booking_payment_id: receipt.id,
              amount_minor: receipt.amount_minor,
            })),
          )
          .execute();

      await trx
        .updateTable("booking_quotations")
        .set({ status: "superseded", superseded_at: now, updated_at: now })
        .where("booking_request_id", "=", bookingId)
        .where("status", "=", "sent")
        .execute();
      await trx
        .updateTable("booking_quotations")
        .set({
          status: "sent",
          sent_at: now,
          updated_at: now,
          expiry_days: input.expiryDays,
          down_payment_minor: downPayment === null ? null : String(downPayment),
          down_payment_required: downPayment !== null,
          auto_confirm_by: input.autoConfirm ? actor : null,
        })
        .where("id", "=", header.id)
        .where("status", "=", "draft")
        .executeTakeFirstOrThrow();

      if (reviewIds.length)
        await trx
          .updateTable("event_days_quotation_reviews")
          .set({ status: "revised", reviewed_by: actor, reviewed_at: now })
          .where("id", "in", reviewIds)
          .where("status", "=", "pending")
          .execute();

      const conversationId = await createQuotationMessageData(
        trx,
        bookingId,
        actor,
        header.id,
      );

      if (!conversationId) throw new MissingConversation();

      await createAuditEventData(trx, {
        id: input.requestId,
        organizer_id: booking.organizer_id,
        actor_id: actor,
        action: "quotation.sent",
        entity_type: "quotation",
        entity_id: header.id,
        metadata: JSON.stringify({
          bookingRequestId: bookingId,
          version: header.version,
          requestDigest: digest,
        }),
      });
      await createNotificationData(
        trx,
        { userId: booking.customer_id, organizerId: booking.organizer_id },
        header.id,
        {
          type: "quotation_sent",
          payload: {
            bookingRequestId: bookingId,
            quotationId: header.id,
            conversationId,
            version: header.version,
          },
        },
      );
      const result = await bookingQuotationDto(trx, header.id);

      if (!result) throw new Error("Saved quotation could not be read");

      return result;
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
