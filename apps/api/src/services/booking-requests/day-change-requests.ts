import type {
  BookingEventDay,
  DayChangeRequest,
  DayChangeProposal,
} from "@event-management/contracts/booking-requests";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  dayChangeDetailSchema,
  dayChangeProposalSchema,
  editDayInputSchema,
  editDaySnapshotSchema,
  getEditDayChanges,
} from "@event-management/contracts/booking-requests";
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
import { normalizeProposal, proposalPlan } from "./day-change-proposals.js";
import { outdateBookingQuotationData } from "../../data/quotations/outdate-event-day-quotation.js";
import { applyInquiryDayAction, savePlan } from "./inquiry-day-actions.js";
import { recordApprovedChange } from "./inquiry-workflow.js";
import { editDaySnapshot } from "./edit-day-snapshot.js";
import { endEventDayData } from "../../data/event-days/end-event-day.js";
import {
  organizerSlotFailure,
  slotTransaction,
  syncDaySlot,
  type OrganizerVenueConflict,
} from "../venue-reservations/booking-slots.js";
import { localClockInstant, localParts } from "./requested-day-times.js";

type SubmitChange =
  | z.output<typeof editDayInputSchema>
  | { kind: "cancel"; proposedDate: null; expectedUpdatedAt?: string }
  | { kind: "reschedule"; proposedDate: string }
  | Extract<DayChangeProposal, { kind: "venue_change" | "service_change" }>;

type DecideChange =
  | {
      decision: "approve";
      availabilityConfirmed?: boolean;
    }
  | { decision: "decline"; declineReason: string };

function readStoredProposal(
  kind: "venue_change" | "service_change",
  stored: unknown,
) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored))
    throw new Error("Invalid stored proposal payload");

  const payload = Object.fromEntries(
    Object.entries(stored).filter(([key]) => key !== "display"),
  );

  const proposal = dayChangeProposalSchema.parse({ kind, payload });

  if (proposal.kind !== "venue_change" && proposal.kind !== "service_change")
    throw new Error("Invalid stored proposal");

  return normalizeProposal(proposal);
}

const conflict = (error: string) => ({ error, status: 409 as const });

const notFound = (error: string) => ({ error, status: 404 as const });

const storedEditSchema = z.object({
  plan: editDayInputSchema.shape.payload.shape.day,
  before: editDaySnapshotSchema,
  after: editDaySnapshotSchema,
});

function publicEditPayload(value: unknown) {
  const { before, after } = storedEditSchema.parse(value);

  const redact = (snapshot: typeof before) => ({
    ...snapshot,
    notes: null,
    services: snapshot.services.map((service) => ({ ...service, notes: null })),
  });

  return { before: redact(before), after: redact(after) };
}

function sameStoredPlan(
  value: unknown,
  plan: z.output<typeof editDayInputSchema>["payload"]["day"],
) {
  const parsed = storedEditSchema.safeParse(value);

  if (!parsed.success) return false;

  const ordered = (day: typeof plan) => ({
    ...day,
    packageAddons:
      day.packageAddons &&
      [...day.packageAddons].sort((a, b) => a.addonId.localeCompare(b.addonId)),
    services:
      day.services &&
      day.services
        .map((service) => ({
          ...service,
          addonQuantities:
            service.addonQuantities &&
            [...service.addonQuantities].sort((a, b) =>
              a.addonId.localeCompare(b.addonId),
            ),
        }))
        .sort((a, b) => a.serviceId.localeCompare(b.serviceId)),
  });

  return isDeepStrictEqual(ordered(parsed.data.plan), ordered(plan));
}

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
            payload:
              row.kind === "edit_day"
                ? publicEditPayload(row.payload)
                : row.payload,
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
      .selectAll()
      .where("id", "=", bookingId)
      .where("customer_id", "=", customerId)
      .where("submitted_at", "is not", null)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return notFound("Event day not found");

    const day = await lockDay(trx, bookingId, dayId);

    if (!day) return notFound("Event day not found");

    if (
      (input.kind === "edit_day" ||
        (input.kind === "cancel" && input.expectedUpdatedAt !== undefined)) &&
      day.revision !== input.expectedUpdatedAt
    )
      return conflict("Event day changed. Refresh and try again");

    if (day.status !== "scheduled")
      return conflict("Only scheduled event days can be changed");

    if (input.kind === "reschedule" && input.proposedDate === day.date)
      return { error: "Choose a different date", status: 400 as const };

    const proposal =
      input.kind === "venue_change" || input.kind === "service_change"
        ? normalizeProposal(input)
        : null;

    if (proposal || input.kind === "edit_day") {
      const workflow = await trx
        .selectFrom("inquiry_workflows")
        .select("closed_at")
        .where("booking_request_id", "=", booking.id)
        .executeTakeFirst();

      if (
        booking.status === "cancelled" ||
        booking.status === "declined" ||
        workflow?.closed_at
      )
        return conflict("This booking is read-only");
    }

    const pending = await selectDayChangeRequests(trx)
      .select("r.payload as payload")
      .where("r.event_day_id", "=", dayId)
      .where("r.status", "=", "pending")
      .executeTakeFirst();

    if (pending) {
      if (
        pending.kind === input.kind &&
        (input.kind === "edit_day"
          ? sameStoredPlan(pending.payload, input.payload.day)
          : proposal
            ? isDeepStrictEqual(
                readStoredProposal(proposal.kind, pending.payload),
                proposal,
              )
            : pending.proposedDate ===
              ("proposedDate" in input ? input.proposedDate : null))
      )
        return { request: dayChangeResponse(pending), status: 200 as const };

      return conflict("This day already has a pending change request");
    }

    let payload: object =
      input.kind === "cancel"
        ? {}
        : input.kind === "reschedule"
          ? { proposedDate: input.proposedDate }
          : input.kind === "edit_day"
            ? {}
            : proposal!.payload;

    if (proposal) {
      if (!booking.time_zone)
        throw new Error("A scheduled day requires a booking time zone");

      const days =
        (await listBookingEventDaysData(trx, [booking.id])).get(booking.id) ??
        [];

      const previous = days.find((item) => item.id === dayId);

      if (!previous) return notFound("Event day not found");

      const resolved = await proposalPlan(
        trx,
        booking.organizer_id,
        previous,
        proposal,
      );

      if ("error" in resolved) return resolved;

      const validation = await savePlan(
        trx,
        booking,
        { days, dayDecisions: [], bookingTimeZone: booking.time_zone },
        customerId,
        resolved.plan,
        previous,
        false,
        "scheduled",
        "customer",
        true,
      );

      if ("error" in validation) return validation;

      if ("unchanged" in validation)
        return conflict("Choose an effective change");

      payload = { ...proposal.payload, display: resolved.display };
    }

    if (input.kind === "edit_day") {
      if (!booking.time_zone) return conflict("Booking time zone is missing");

      const days =
        (await listBookingEventDaysData(trx, [booking.id])).get(booking.id) ??
        [];

      const previous = days.find((item) => item.id === dayId);

      if (!previous) return notFound("Event day not found");

      const preview = await previewEdit(
        trx,
        booking,
        days,
        previous,
        customerId,
        input.payload.day,
      );

      if ("error" in preview) return preview;

      if (!getEditDayChanges(preview.before, preview.after).length)
        return conflict("Choose an effective change");

      payload = {
        plan: input.payload.day,
        before: preview.before,
        after: preview.after,
      };
    }

    const { id } = await trx
      .insertInto("event_day_change_requests")
      .values({
        booking_request_id: bookingId,
        event_day_id: dayId,
        source_day_updated_at: day.revision,
        kind: input.kind,
        payload: JSON.stringify(payload),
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

async function previewEdit(
  trx: Transaction<DB>,
  booking: Parameters<typeof savePlan>[1],
  days: BookingEventDay[],
  previous: BookingEventDay,
  actorId: string,
  day: Parameters<typeof savePlan>[4],
) {
  if (!booking.time_zone || !day.startsAt || !day.endsAt)
    return { error: "Enter a date, start and end times", status: 400 as const };

  const validation = await savePlan(
    trx,
    booking,
    { days, dayDecisions: [], bookingTimeZone: booking.time_zone },
    actorId,
    day,
    previous,
    false,
    "scheduled",
    "customer",
    true,
    true,
  );

  if ("error" in validation) return validation;

  let before: ReturnType<typeof editDaySnapshot>;

  try {
    before = editDaySnapshot(previous);
  } catch {
    return conflict("The saved selections can no longer be displayed");
  }

  if ("unchanged" in validation) return { before, after: before };

  await sql`SAVEPOINT edit_day_preview`.execute(trx);

  try {
    const result = await savePlan(
      trx,
      booking,
      { days, dayDecisions: [], bookingTimeZone: booking.time_zone },
      actorId,
      day,
      previous,
      true,
      "scheduled",
      "customer",
      false,
      true,
    );

    if ("error" in result) return result;

    if ("unchanged" in result) return { before, after: before };

    const updated = (
      (await listBookingEventDaysData(trx, [booking.id])).get(booking.id) ?? []
    ).find((item) => item.id === result.id);

    if (!updated) throw new Error("Projected day missing");

    try {
      return { before, after: editDaySnapshot(updated) };
    } catch {
      return conflict("The selected items can no longer be displayed");
    }
  } finally {
    await sql`ROLLBACK TO SAVEPOINT edit_day_preview`.execute(trx);
    await sql`RELEASE SAVEPOINT edit_day_preview`.execute(trx);
  }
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
  | {
      error: string;
      status: 400 | 403 | 404 | 409;
      venueConflict?: OrganizerVenueConflict;
    }
> {
  return slotTransaction(db, organizerSlotFailure, async (trx) => {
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

    const lockedDay = await lockDay(trx, booking.id, reference.eventDayId);

    if (!lockedDay) return notFound("Event day not found");

    const lockedRequest = await trx
      .selectFrom("event_day_change_requests")
      .select("id")
      .where("id", "=", requestId)
      .where("booking_request_id", "=", booking.id)
      .forUpdate()
      .executeTakeFirst();

    if (!lockedRequest) return notFound("Change request not found");

    const request = await query
      .select("r.payload as payload")
      .executeTakeFirstOrThrow();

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
      if (
        lockedDay.status !== "scheduled" ||
        lockedDay.revision !== request.sourceDayRevision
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
      let action:
        | Extract<
            Parameters<typeof recordApprovedChange>[4],
            { kind: "move_day" | "cancel_day" }
          >
        | undefined;

      if (request.kind === "edit_day") {
        const workflow = await trx
          .selectFrom("inquiry_workflows")
          .select("closed_at")
          .where("booking_request_id", "=", booking.id)
          .executeTakeFirst();

        if (
          booking.status === "cancelled" ||
          booking.status === "declined" ||
          workflow?.closed_at
        )
          return conflict("This booking is read-only");

        const original = days.find(({ id }) => id === request.eventDayId);

        if (!original) return conflict("The event day no longer exists");

        const stored = storedEditSchema.safeParse(request.payload);

        if (!stored.success) return conflict("The stored change is invalid");

        const plan = stored.data.plan;
        const preview = await previewEdit(
          trx,
          booking,
          days,
          original,
          actorId,
          plan,
        );

        if ("error" in preview) return preview;

        if (
          getEditDayChanges(preview.before, stored.data.before).length ||
          getEditDayChanges(preview.after, stored.data.after).length
        )
          return conflict(
            "The selections changed after this request was submitted",
          );

        if (!getEditDayChanges(preview.before, preview.after).length)
          return conflict("The event day already has this selection");

        const scheduleChanged =
          preview.before.date !== preview.after.date ||
          preview.before.startsAt !== preview.after.startsAt ||
          preview.before.endsAt !== preview.after.endsAt;

        if (scheduleChanged && input.availabilityConfirmed !== true)
          return {
            error: "Confirm availability for the updated schedule",
            status: 400 as const,
          };

        const dateChanged = preview.before.date !== preview.after.date;
        const moved = scheduleChanged;
        const result = await savePlan(
          trx,
          booking,
          state,
          actorId,
          plan,
          original,
          moved,
          "scheduled",
          "customer",
          false,
          true,
        );

        // Validation completed immediately above. Throw if it unexpectedly fails so no write can commit.
        if ("error" in result || "unchanged" in result)
          throw new Error("Validated day change failed to apply");

        await syncDaySlot(trx, result.id, moved ? original.id : undefined);

        if (moved) {
          replacementDayId = result.id;
          await endEventDayData(trx, original.id, "moved", result.id);
        }

        await outdateBookingQuotationData(trx, booking.id);
        await touchBookingRevisionData(trx, booking.id);
        await recordApprovedChange(
          trx,
          booking.id,
          actorId,
          request.id,
          moved
            ? { kind: "move_day", eventDayId: original.id, day: plan }
            : { kind: "save_day", eventDayId: original.id, day: plan },
          {
            summary: dateChanged
              ? "Event day moved"
              : "Event day change approved",
            scope: dateChanged
              ? [
                  { label: "Previous date", value: original.date },
                  { label: "Replacement date", value: preview.after.date },
                ]
              : [{ label: "Date", value: original.date }],
            notification: {
              sourceEventId: request.id,
              content: {
                type: "event_day_updated",
                payload: {
                  bookingRequestId: booking.id,
                  eventDayId: result.id,
                  change: dateChanged ? "moved" : "edit_day",
                  date: preview.after.date,
                  previousDate: dateChanged ? original.date : null,
                },
              },
            },
          },
        );
      } else if (
        request.kind === "venue_change" ||
        request.kind === "service_change"
      ) {
        const workflow = await trx
          .selectFrom("inquiry_workflows")
          .select("closed_at")
          .where("booking_request_id", "=", booking.id)
          .executeTakeFirst();

        if (
          booking.status === "cancelled" ||
          booking.status === "declined" ||
          workflow?.closed_at
        )
          return conflict("This booking is read-only");

        const proposal = readStoredProposal(request.kind, request.payload);

        const original = days.find(({ id }) => id === request.eventDayId);

        if (!original) return conflict("The event day no longer exists");

        const resolved = await proposalPlan(
          trx,
          booking.organizer_id,
          original,
          proposal,
        );

        if ("error" in resolved) return resolved;

        const result = await savePlan(
          trx,
          booking,
          state,
          actorId,
          resolved.plan,
          original,
          false,
          "scheduled",
          "customer",
        );

        if ("error" in result) return result;

        if ("unchanged" in result)
          return conflict("The event day already has this selection");

        await outdateBookingQuotationData(trx, booking.id);
        await syncDaySlot(trx, original.id);
        await touchBookingRevisionData(trx, booking.id);
        await recordApprovedChange(
          trx,
          booking.id,
          actorId,
          request.id,
          { kind: "save_day", eventDayId: original.id, day: resolved.plan },
          {
            summary:
              request.kind === "venue_change"
                ? "Venue change approved"
                : "Service change approved",
            scope: [{ label: "Date", value: original.date }],
            notification: {
              sourceEventId: request.id,
              content: {
                type: "event_day_updated",
                payload: {
                  bookingRequestId: booking.id,
                  eventDayId: original.id,
                  change: request.kind,
                  date: original.date,
                  previousDate: null,
                },
              },
            },
          },
        );
      } else if (request.kind === "reschedule") {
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

      if (action) {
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
