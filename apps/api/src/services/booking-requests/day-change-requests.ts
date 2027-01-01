import type {
  BookingEventDay,
  DayChangeRequest,
} from "@event-management/contracts/booking-requests";
import { dayChangeDetailSchema } from "@event-management/contracts/booking-requests";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import {
  dayChangeResponse,
  selectDayChangeRequests,
  sourceDayRevision,
} from "../../data/booking-requests/day-change-requests.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import type { DB } from "../../db/types.js";
import { applyInquiryDayAction } from "./inquiry-day-actions.js";
import { recordApprovedChange } from "./inquiry-workflow.js";
import { localClockInstant, localParts } from "./requested-day-times.js";

type SubmitChange =
  | { kind: "cancel"; proposedDate: null }
  | { kind: "reschedule"; proposedDate: string };

type DecideChange =
  | {
      decision: "approve";
      availabilityConfirmed?: boolean;
    }
  | { decision: "decline"; declineReason: string };

const conflict = (error: string) => ({ error, status: 409 as const });

const notFound = (error: string) => ({ error, status: 404 as const });

export async function listDayChangeRequests(
  db: Kysely<DB>,
  scope: { customerId: string } | { organizerId: string },
  requestId?: string,
) {
  const query = selectDayChangeRequests(db).where(
    "customerId" in scope ? "b.customer_id" : "b.organizer_id",
    "=",
    "customerId" in scope ? scope.customerId : scope.organizerId,
  );

  if (requestId) {
    const row = await query
      .where("r.id", "=", requestId)
      .select("r.payload as payload")
      .executeTakeFirst();

    return row
      ? [
          dayChangeDetailSchema.parse({
            ...dayChangeResponse(row),
            payload: row.payload,
          }),
        ]
      : [];
  }

  const requests = await query
    .orderBy("r.created_at", "desc")
    .orderBy("r.id", "desc")
    .execute();

  return requests.map(dayChangeResponse);
}

function lockDay(trx: Transaction<DB>, bookingId: string, dayId: string) {
  return trx
    .selectFrom("event_days")
    .select([
      "status",
      sql<string>`event_date::text`.as("date"),
      sourceDayRevision.as("revision"),
    ])
    .where("booking_request_id", "=", bookingId)
    .where("id", "=", dayId)
    .forUpdate()
    .executeTakeFirst();
}

export async function submitDayChangeRequest(
  db: Kysely<DB>,
  customerId: string,
  bookingId: string,
  dayId: string,
  input: SubmitChange,
): Promise<
  | { request: DayChangeRequest; status: 200 | 201 }
  | { error: string; status: 400 | 404 | 409 }
> {
  return db.transaction().execute(async (trx) => {
    const booking = await trx
      .selectFrom("booking_requests")
      .select(["id", "organizer_id"])
      .where("id", "=", bookingId)
      .where("customer_id", "=", customerId)
      .where("submitted_at", "is not", null)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return notFound("Event day not found");

    const day = await lockDay(trx, bookingId, dayId);

    if (!day) return notFound("Event day not found");

    if (day.status !== "scheduled")
      return conflict("Only scheduled event days can be changed");

    if (input.proposedDate === day.date)
      return { error: "Choose a different date", status: 400 as const };

    const pending = await selectDayChangeRequests(trx)
      .where("r.event_day_id", "=", dayId)
      .where("r.status", "=", "pending")
      .executeTakeFirst();

    if (pending) {
      if (
        pending.kind === input.kind &&
        pending.proposedDate === input.proposedDate
      )
        return { request: dayChangeResponse(pending), status: 200 as const };

      return conflict("This day already has a pending change request");
    }

    const { id } = await trx
      .insertInto("event_day_change_requests")
      .values({
        booking_request_id: bookingId,
        event_day_id: dayId,
        source_day_updated_at: day.revision,
        kind: input.kind,
        payload: JSON.stringify(
          input.kind === "cancel" ? {} : { proposedDate: input.proposedDate },
        ),
        requested_by: customerId,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    const request = await selectDayChangeRequests(trx)
      .where("r.id", "=", id)
      .executeTakeFirstOrThrow();

    await createNotificationData(
      trx,
      { role: "admin", organizerId: booking.organizer_id },
      id,
      {
        type: "day_change_requested",
        payload: {
          bookingRequestId: bookingId,
          organizerId: booking.organizer_id,
          kind: input.kind,
          date: request.date,
          proposedDate: request.proposedDate,
        },
      },
    );

    return { request: dayChangeResponse(request), status: 201 as const };
  });
}

function moveSchedule(day: BookingEventDay, date: string, zone: string) {
  if (!day.startsAt || !day.endsAt) return null;

  const daysOffset = Date.parse(date) - Date.parse(day.date);

  const relocate = (value: string) => {
    const original = new Date(value);
    const local = localParts(original, zone);
    const dest = new Date(Date.parse(local.date) + daysOffset);
    const destDate = dest.toISOString().split("T")[0]!;

    if (!/^\d{4}-/.test(destDate)) return null;

    const time = localClockInstant(destDate, local.clock, zone);

    if (!time) return null;

    time.setUTCMilliseconds(original.getUTCMilliseconds());

    return time.toISOString();
  };

  const startsAt = relocate(day.startsAt);
  const endsAt = relocate(day.endsAt);

  return startsAt && endsAt ? { startsAt, endsAt } : null;
}

export async function decideDayChangeRequest(
  db: Kysely<DB>,
  organizerId: string,
  actorId: string,
  requestId: string,
  input: DecideChange,
): Promise<
  | { request: DayChangeRequest }
  | { error: string; status: 400 | 403 | 404 | 409 }
> {
  return db.transaction().execute(async (trx) => {
    const query = selectDayChangeRequests(trx)
      .where("r.id", "=", requestId)
      .where("b.organizer_id", "=", organizerId);
    const reference = await query.executeTakeFirst();

    if (!reference) return notFound("Change request not found");

    // Organizer workflow edits and customer submissions also lock the booking first.
    const booking = await trx
      .selectFrom("booking_requests")
      .selectAll()
      .where("id", "=", reference.bookingId)
      .where("organizer_id", "=", organizerId)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return notFound("Change request not found");

    const membership = await trx
      .selectFrom("organizer_memberships")
      .select("role")
      .where("organizer_id", "=", organizerId)
      .where("user_id", "=", actorId)
      .where(activeOrganizerManager("organizer_memberships"))
      .forShare()
      .executeTakeFirst();

    if (!membership)
      return { error: "Organizer admin access required", status: 403 as const };

    const request = await query.executeTakeFirstOrThrow();

    if (request.kind !== "cancel" && request.kind !== "reschedule")
      return conflict("This change request cannot be decided yet");

    const status = input.decision === "approve" ? "approved" : "declined";

    if (request.status === status)
      return { request: dayChangeResponse(request) };

    if (request.status !== "pending")
      return conflict(
        request.status === "closed"
          ? "This request was closed because the booking was cancelled"
          : "This request was already decided",
      );

    let replacementDayId: string | null = null;

    if (input.decision === "approve") {
      const day = await lockDay(trx, booking.id, request.eventDayId);

      if (
        day?.status !== "scheduled" ||
        day.revision !== request.sourceDayRevision
      )
        return conflict(
          "The event day changed after this request was submitted",
        );

      const zone = booking.time_zone;

      if (!zone)
        throw new Error("A scheduled day requires a booking time zone");

      const days =
        (await listBookingEventDaysData(trx, [booking.id])).get(booking.id) ??
        [];
      const at = new Date().toISOString();
      const state = { days, dayDecisions: [], bookingTimeZone: zone };
      let action: Parameters<typeof recordApprovedChange>[4];

      if (request.kind === "reschedule") {
        if (input.availabilityConfirmed !== true)
          return {
            error: "Confirm availability for the replacement day",
            status: 400 as const,
          };

        const original = days.find(({ id }) => id === request.eventDayId)!;

        const date = request.proposedDate!;
        const times = moveSchedule(original, date, zone);

        if (!times)
          return conflict(
            "The original times cannot be used on the new date in this time zone",
          );

        const selections = {
          venueId: original.venueId,
          packageId: original.packageId,
        };
        action = {
          kind: "move_day",
          eventDayId: original.id,
          day: {
            date,
            ...times,
            guestCount: original.guestCount,
            setup: original.setup,
            notes: original.notes,
            ...selections,
          },
        };
      } else {
        action = { kind: "cancel_day", eventDayId: request.eventDayId };
      }

      const result = await applyInquiryDayAction(
        trx,
        booking,
        state,
        actorId,
        action,
        at,
      );

      if (!result) throw new Error("Approved change did not update the day");

      if ("error" in result) return result;

      if (action.kind === "move_day") {
        const moved = await trx
          .selectFrom("event_days")
          .select("replacement_event_day_id")
          .where("id", "=", request.eventDayId)
          .executeTakeFirstOrThrow();
        replacementDayId = moved.replacement_event_day_id;
      }

      await touchBookingRevisionData(trx, booking.id);
      await recordApprovedChange(
        trx,
        booking.id,
        actorId,
        request.id,
        action,
        result,
      );
    }

    await trx
      .updateTable("event_day_change_requests")
      .set({
        status,
        decline_reason:
          input.decision === "decline" ? input.declineReason : null,
        replacement_day_id: replacementDayId,
        decided_at: sql<Date>`clock_timestamp()`,
        decided_by: actorId,
      })
      .where("id", "=", requestId)
      .execute();

    // An approval already notified the customer about the moved or cancelled day.
    if (input.decision === "decline" && booking.customer_id)
      await createNotificationData(
        trx,
        { userId: booking.customer_id, organizerId },
        requestId,
        {
          type: "day_change_declined",
          payload: {
            bookingRequestId: booking.id,
            reason: input.declineReason,
            kind: request.kind,
            date: request.date,
            proposedDate: request.proposedDate,
          },
        },
      );

    return {
      request: dayChangeResponse(await query.executeTakeFirstOrThrow()),
    };
  });
}
