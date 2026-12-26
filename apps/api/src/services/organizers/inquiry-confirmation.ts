import { randomUUID } from "node:crypto";
import {
  confirmationStateSchema,
  type ConfirmInquiryInput,
} from "@event-management/contracts/inquiry-confirmation";
import {
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  noInquiryPlanning,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely, type Transaction } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import { selectSubmittedBookings } from "../../data/booking-requests/select-submitted-bookings.js";
import { hasBookingSubmissionSource } from "../../data/booking-requests/submission-source.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import {
  findLatestSentQuotation,
  findQuoteData,
} from "../../data/quotations/find-quotation.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { loadInquiryWorkflow } from "../booking-requests/inquiry-workflow.js";
import { requestedDayReadinessError } from "../booking-requests/requested-day-times.js";
import { matchesBookingPlan } from "../quotations/booking-quotation.js";
import { quotationDto } from "../quotations/review-quotation.js";

type Viewer = {
  organizerId: string;
  bookingId: string;
  actorId: string;
  inquiryOnly: boolean;
};

type Database = Kysely<DB> | Transaction<DB>;

async function findBooking(db: Database, viewer: Viewer, lock: boolean) {
  const booking = await selectSubmittedBookings(db)
    .where("id", "=", viewer.bookingId)
    .where("organizer_id", "=", viewer.organizerId)
    .$if(viewer.inquiryOnly, (query) =>
      query
        .where("customer_id", "=", viewer.actorId)
        .where(hasBookingSubmissionSource("booking_requests", "storefront")),
    )
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();

  if (!booking) return serviceError("Inquiry not found", 404);

  if (viewer.inquiryOnly)
    return serviceError("Organizer management access required", 403);

  const manager = await db
    .selectFrom("organizer_memberships")
    .select("role")
    .where("organizer_id", "=", viewer.organizerId)
    .where("user_id", "=", viewer.actorId)
    .where(activeOrganizerManager("organizer_memberships"))
    .$if(lock, (query) => query.forShare())
    .executeTakeFirst();

  return manager
    ? booking
    : serviceError("Organizer management access required", 403);
}

async function loadReview(
  trx: Transaction<DB>,
  viewer: Viewer,
  eventDayId: string,
) {
  const workflow = await loadInquiryWorkflow(trx, {
    organizerId: viewer.organizerId,
    bookingId: viewer.bookingId,
    storefrontOnly: false,
  });

  if ("error" in workflow) return serviceError(workflow.error, workflow.status);

  const day = workflow.days.find((candidate) => candidate.id === eventDayId);

  if (!day) return serviceError("Event day not found", 404);

  const brief = await trx
    .selectFrom("inquiry_event_briefs")
    .select(["confirmed_at", "quotation_id", "tasks"])
    .where("booking_request_id", "=", viewer.bookingId)
    .where("organizer_id", "=", viewer.organizerId)
    .where("event_day_id", "=", eventDayId)
    .executeTakeFirst();
  const quote = await findLatestSentQuotation(trx, eventDayId);
  const confirmedQuote = brief
    ? await findQuoteData(trx, brief.quotation_id)
    : null;

  if (brief && !confirmedQuote) throw new Error("Confirmed quotation missing");

  const readOnly = Boolean(
    brief ||
    workflow.closedAt ||
    workflow.terminalState === "cancelled" ||
    workflow.terminalState === "declined" ||
    day.status !== "requested",
  );
  const blockers: Array<{
    kind: "day" | "planning" | "quote" | "review";
    message: string;
  }> = [];

  if (!readOnly) {
    if (!inquiryPlanningScope(day).available)
      blockers.push({ kind: "planning", message: noInquiryPlanning });

    for (const group of applicableInquiryDayChecks(day)) {
      const reason = requestedDayReadinessError(
        day,
        workflow.bookingTimeZone,
        group,
      );

      const check = workflow.checks.find(
        (item) => item.eventDayId === day.id && item.group === group,
      );

      if (
        reason ||
        !check ||
        check.status !== "works" ||
        check.stale ||
        check.blockedReason
      )
        blockers.push({
          kind: "day",
          message:
            reason ??
            check?.blockedReason ??
            "Complete the current day checks.",
        });
    }

    if (!quote)
      blockers.push({ kind: "quote", message: "Send the itemized quote." });
    else if (quote.customer_response !== "accepted" || quote.withdrawn_at)
      blockers.push({
        kind: "quote",
        message:
          "Wait for the customer to accept the current booking quotation.",
      });
    else if (
      !(await matchesBookingPlan(
        trx,
        viewer.bookingId,
        quote.booking_quotation_id,
        true,
      ))
    )
      blockers.push({
        kind: "review",
        message:
          "The booking has changed. Review all days and send an updated quotation for acceptance.",
      });
  }

  const currentQuote = quote ? quotationDto(quote) : null;
  const state = confirmationStateSchema.parse({
    eventDayId,
    canConfirm: !readOnly && blockers.length === 0 && currentQuote !== null,
    readOnly,
    blockers,
    currentQuote,
    brief:
      brief && confirmedQuote
        ? {
            confirmedAt: brief.confirmed_at.toISOString(),
            timeZone: workflow.bookingTimeZone,
            day: {
              id: day.id,
              date: day.date,
              startsAt: day.startsAt,
              endsAt: day.endsAt,
              endDate: day.endDate,
              status: day.status,
            },
            quotation: quotationDto(confirmedQuote),
            tasks: brief.tasks,
          }
        : null,
  });

  return { state, brief, workflow, day };
}

export function getInquiryConfirmation(
  db: Kysely<DB>,
  viewer: Viewer,
  eventDayId: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await findBooking(trx, viewer, false);

      if ("message" in booking) return booking;

      const review = await loadReview(trx, viewer, eventDayId);

      return "message" in review ? review : review.state;
    });
}

export function confirmInquiry(
  db: Kysely<DB>,
  viewer: Viewer,
  input: ConfirmInquiryInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await findBooking(trx, viewer, true);

    if ("message" in booking) return booking;

    const day = await trx
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", booking.id)
      .where("id", "=", input.eventDayId)
      .forUpdate()
      .executeTakeFirst();

    if (!day) return serviceError("Event day not found", 404);

    const review = await loadReview(trx, viewer, input.eventDayId);

    if ("message" in review) return review;

    if (review.brief) {
      return review.brief.quotation_id === input.quotationId
        ? review.state
        : serviceError("This day already has a confirmed event brief", 409);
    }

    if (
      !review.state.currentQuote ||
      review.state.currentQuote.id !== input.quotationId
    )
      return serviceError(
        "Issue and review a current quotation before confirming.",
        409,
      );

    if (!review.state.canConfirm)
      return serviceError(
        review.state.blockers.map(({ message }) => message).join(" ") ||
          "Only an open day can be confirmed",
        409,
      );

    const updated = await trx
      .updateTable("event_days")
      .set({ status: "scheduled", updated_at: sql<Date>`clock_timestamp()` })
      .where("id", "=", input.eventDayId)
      .where("booking_request_id", "=", booking.id)
      .where("status", "=", "requested")
      .executeTakeFirst();

    if (updated.numUpdatedRows !== 1n)
      throw new Error("Confirmation could not schedule the selected day");

    const followUp = review.workflow.followUp;
    await trx
      .insertInto("inquiry_event_briefs")
      .values({
        organizer_id: viewer.organizerId,
        booking_request_id: booking.id,
        event_day_id: input.eventDayId,
        quotation_id: input.quotationId,
        confirmed_by: viewer.actorId,
        rule_snapshot: JSON.stringify({
          selections: {
            packageName: review.day.packageName,
            packageMaxGuests: review.day.packageMaxGuests,
            venueName: review.day.venueName,
            services: review.day.services.map(
              ({ serviceId, name, included }) => ({
                serviceId,
                name,
                included,
              }),
            ),
          },
        }),
        tasks: JSON.stringify(
          followUp ? [{ action: followUp.action, dueOn: followUp.dueOn }] : [],
        ),
      })
      .execute();
    await touchBookingRevisionData(trx, booking.id);
    await postInquiryMilestone(trx, {
      ...viewer,
      kind: "booking_confirmed",
      body: `Event day confirmed for quotation version ${review.state.currentQuote.version}.`,
    });

    if (booking.customer_id)
      await createNotificationData(
        trx,
        { userId: booking.customer_id, organizerId: viewer.organizerId },
        randomUUID(),
        {
          type: "event_day_updated",
          payload: {
            bookingRequestId: booking.id,
            eventDayId: input.eventDayId,
            change: "confirmed",
            date: review.day.date,
            previousDate: null,
          },
        },
      );

    const saved = await loadReview(trx, viewer, input.eventDayId);

    return "message" in saved ? saved : saved.state;
  });
}
