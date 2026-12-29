import {
  dailyCapacityWarning,
  unacknowledgedAdvisories,
} from "@event-management/contracts/daily-capacity";
import {
  confirmationStateSchema,
  type ConfirmInquiryInput,
} from "@event-management/contracts/inquiry-confirmation";
import { sql, type Kysely, type Transaction } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import {
  loadDailyCapacityAdvisories,
  loadDailyCapacityStatus,
  venueIdsForStoredDay,
  type DailyCapacityTarget,
} from "../../data/booking-requests/daily-capacity.js";
import { selectSubmittedBookings } from "../../data/booking-requests/select-submitted-bookings.js";
import { hasBookingSubmissionSource } from "../../data/booking-requests/submission-source.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { organizerAllows } from "../../data/subscriptions/access.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { loadInquiryWorkflow } from "../booking-requests/inquiry-workflow.js";
import {
  bookingQuotationDto,
  matchesBookingPlan,
  quotationWasConfirmed,
} from "../quotations/booking-quotation.js";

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

async function capacityTargets(
  trx: Transaction<DB>,
  days: readonly { id: string; date: string }[],
): Promise<DailyCapacityTarget[]> {
  const targets: DailyCapacityTarget[] = [];

  for (const day of days)
    for (const venueId of await venueIdsForStoredDay(trx, day.id))
      targets.push({ venueId, date: day.date });

  return targets;
}

async function loadReview(
  trx: Transaction<DB>,
  viewer: Viewer,
  includeAdvisories = true,
) {
  const workflow = await loadInquiryWorkflow(trx, {
    organizerId: viewer.organizerId,
    bookingId: viewer.bookingId,
    storefrontOnly: false,
  });

  if ("error" in workflow) return serviceError(workflow.error, workflow.status);

  const current = await trx
    .selectFrom("booking_quotations")
    .select("id")
    .where("booking_request_id", "=", viewer.bookingId)
    .where("status", "=", "sent")
    .executeTakeFirst();
  const brief = await trx
    .selectFrom("inquiry_event_briefs as brief")
    .innerJoin(
      "event_days_quotations as section",
      "section.id",
      "brief.quotation_id",
    )
    .select([
      "brief.confirmed_at",
      "brief.tasks",
      "section.booking_quotation_id",
    ])
    .where("brief.booking_request_id", "=", viewer.bookingId)
    .where("brief.organizer_id", "=", viewer.organizerId)
    .orderBy("brief.confirmed_at", "desc")
    .orderBy("brief.id", "desc")
    .executeTakeFirst();
  const currentQuotation = current
    ? await bookingQuotationDto(trx, current.id)
    : null;
  const confirmedQuotation = brief
    ? brief.booking_quotation_id === currentQuotation?.id
      ? currentQuotation
      : await bookingQuotationDto(trx, brief.booking_quotation_id)
    : null;

  if (brief && !confirmedQuotation)
    throw new Error("Confirmed quotation missing");

  const days = workflow.days.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );

  const alreadyConfirmed = Boolean(
    brief &&
    currentQuotation &&
    currentQuotation.id === brief.booking_quotation_id &&
    days.every(
      ({ id, status }) =>
        status === "scheduled" &&
        currentQuotation.days.some((day) => day.eventDayId === id),
    ),
  );

  const readOnly = Boolean(
    workflow.closedAt ||
    workflow.terminalState === "cancelled" ||
    workflow.terminalState === "declined" ||
    alreadyConfirmed,
  );
  const blockers: Array<{
    kind: "day" | "planning" | "quote" | "review" | "payment";
    eventDayId: string | null;
    message: string;
  }> = [];

  if (!readOnly) {
    if (!days.length)
      blockers.push({
        kind: "day",
        eventDayId: null,
        message: "Add an active event day.",
      });

    for (const decision of workflow.dayDecisions) {
      if (decision.blockedReason || !decision.confirmedAt)
        blockers.push({
          kind: "planning",
          eventDayId: decision.eventDayId,
          message:
            decision.blockedReason ?? "Confirm this requested day first.",
        });
    }

    if (!currentQuotation)
      blockers.push({
        kind: "quote",
        eventDayId: null,
        message: "Send the booking quotation.",
      });
    else if (
      currentQuotation.customerResponse !== "accepted" ||
      currentQuotation.withdrawnAt
    )
      blockers.push({
        kind: "quote",
        eventDayId: null,
        message:
          "Wait for the customer to accept the current booking quotation.",
      });
    else if (
      !(await matchesBookingPlan(
        trx,
        viewer.bookingId,
        currentQuotation.id,
        true,
      ))
    )
      blockers.push({
        kind: "review",
        eventDayId: null,
        message:
          "The booking has changed. Review all days and send an updated quotation for acceptance.",
      });

    // Manual and automatic confirmation share this gate.
    if (
      currentQuotation?.customerResponse === "accepted" &&
      !currentQuotation.withdrawnAt &&
      currentQuotation.payment.dueMinor > 0
    )
      blockers.push({
        kind: "payment",
        eventDayId: null,
        message:
          currentQuotation.expiresAt &&
          Date.parse(currentQuotation.expiresAt) <= Date.now()
            ? "The down payment was not completed before the quotation expired. Send an updated quotation."
            : "Wait for the customer to pay the down payment.",
      });
  }

  const dailyCapacity =
    includeAdvisories && !readOnly && blockers.length === 0
      ? await loadDailyCapacityAdvisories(trx, {
          organizerId: viewer.organizerId,
          bookingId: viewer.bookingId,
          targets: await capacityTargets(
            trx,
            days.filter(({ status }) => status === "requested"),
          ),
        })
      : [];

  const state = confirmationStateSchema.parse({
    bookingRequestId: viewer.bookingId,
    timeZone: workflow.bookingTimeZone,
    canConfirm: !readOnly && blockers.length === 0,
    readOnly,
    blockers,
    dailyCapacity,
    currentQuotation: currentQuotation ?? null,
    confirmed:
      brief && confirmedQuotation
        ? {
            confirmedAt: brief.confirmed_at.toISOString(),
            quotation: confirmedQuotation,
            tasks: brief.tasks,
          }
        : null,
  });

  return { state, workflow, days };
}

export async function getVenueDailyCapacity(
  db: Kysely<DB>,
  input: {
    organizerId: string;
    actorId: string;
    venueId: string;
    date: string;
    bookingId: string | null;
  },
) {
  const manager = await db
    .selectFrom("organizer_memberships")
    .select("role")
    .where("organizer_id", "=", input.organizerId)
    .where("user_id", "=", input.actorId)
    .where(activeOrganizerManager("organizer_memberships"))
    .executeTakeFirst();

  if (!manager)
    return serviceError("Organizer management access required", 403);

  let bookingId = input.bookingId;

  if (bookingId) {
    const booking = await db
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .where("organizer_id", "=", input.organizerId)
      .executeTakeFirst();

    if (!booking) bookingId = null;
  }

  const status = await loadDailyCapacityStatus(db, {
    organizerId: input.organizerId,
    venueId: input.venueId,
    date: input.date,
    bookingId,
  });

  return status ?? serviceError("Venue not found", 404);
}

export function getInquiryConfirmation(db: Kysely<DB>, viewer: Viewer) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await findBooking(trx, viewer, false);

      if ("message" in booking) return booking;

      const review = await loadReview(trx, viewer);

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

    await trx
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", booking.id)
      .where("status", "in", ["requested", "scheduled"])
      .orderBy("id")
      .forUpdate()
      .execute();

    const review = await loadReview(trx, viewer, false);

    if ("message" in review) return review;

    const quote = review.state.currentQuotation;

    if (!quote || quote.id !== input.quotationId)
      return serviceError(
        "Issue and review a current booking quotation before confirming.",
        409,
      );

    if (await quotationWasConfirmed(trx, quote.id)) return review.state;

    if (!review.state.canConfirm)
      return serviceError(
        review.state.blockers.map(({ message }) => message).join(" ") ||
          "Only an open booking can be confirmed",
        409,
      );

    const advisories = await loadDailyCapacityAdvisories(trx, {
      organizerId: viewer.organizerId,
      bookingId: booking.id,
      targets: await capacityTargets(
        trx,
        review.days.filter(({ status }) => status === "requested"),
      ),
      lock: true,
      trx,
    });

    const [warning] = unacknowledgedAdvisories(
      advisories,
      input.acknowledgedDailyCapacity,
    );

    if (warning)
      return {
        ...serviceError(dailyCapacityWarning(warning), 409),
        dailyCapacity: advisories,
      };

    await trx
      .updateTable("event_days")
      .set({ status: "scheduled", updated_at: sql<Date>`clock_timestamp()` })
      .where("booking_request_id", "=", booking.id)
      .where("status", "=", "requested")
      .execute();

    const followUp = review.workflow.followUp;

    const at = await sql<{ now: Date }>`select clock_timestamp() as now`
      .execute(trx)
      .then(({ rows }) => rows[0]!.now);

    const sections = new Map(quote.days.map((day) => [day.eventDayId, day.id]));

    await trx
      .insertInto("inquiry_event_briefs")
      .values(
        review.days.map((day) => ({
          organizer_id: viewer.organizerId,
          booking_request_id: booking.id,
          event_day_id: day.id,
          quotation_id: sections.get(day.id)!,
          confirmed_by: viewer.actorId,
          confirmed_at: at,
          tasks: JSON.stringify(
            followUp
              ? [{ action: followUp.action, dueOn: followUp.dueOn }]
              : [],
          ),
        })),
      )
      .execute();
    await touchBookingRevisionData(trx, booking.id);
    const milestone = await postInquiryMilestone(trx, {
      ...viewer,
      kind: "booking_confirmed",
      body: `Booking confirmed for quotation version ${quote.version}.`,
    });

    if (booking.customer_id)
      await createNotificationData(
        trx,
        { userId: booking.customer_id, organizerId: viewer.organizerId },
        milestone,
        {
          type: "booking_confirmed",
          payload: {
            bookingRequestId: booking.id,
            quotationId: quote.id,
            dates: quote.days.map(({ eventDate }) => eventDate),
          },
        },
      );

    const saved = await loadReview(trx, viewer);

    if ("message" in saved) throw new Error(saved.message);

    return saved.state;
  });
}

// Runs after a covered acceptance or a verified payment, for organizers who
// opted in. Anything still blocking leaves the booking for manual confirmation.
export async function autoConfirmBooking(db: Kysely<DB>, quotationId: string) {
  const quote = await db
    .selectFrom("booking_quotations as q")
    .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
    .select(["q.auto_confirm_by", "b.id as bookingId", "b.organizer_id"])
    .where("q.id", "=", quotationId)
    .where("q.status", "=", "sent")
    .executeTakeFirst();

  if (
    !quote?.auto_confirm_by ||
    !(await organizerAllows(db, quote.organizer_id, "manage"))
  )
    return;

  await confirmInquiry(
    db,
    {
      organizerId: quote.organizer_id,
      bookingId: quote.bookingId,
      actorId: quote.auto_confirm_by,
      inquiryOnly: false,
    },
    { quotationId },
  );
}
