import type { z } from "@hono/zod-openapi";
import {
  editDayInputSchema,
  requestedVenueChangeSchema,
} from "@event-management/contracts/booking-requests";
import { sourceDayRevision } from "../../data/booking-requests/day-change-requests.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import { savePlan } from "./inquiry-day-actions.js";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { lockBookingRequestData } from "../../data/booking-requests/lock-booking-request.js";
import { recordDayQuotationReviews } from "../../data/booking-requests/inquiry-workflow-records.js";
import {
  outdateBookingQuotationData,
  outdateEventDayQuotationData,
} from "../../data/quotations/outdate-event-day-quotation.js";
import {
  bookingRevision,
  nextBookingRevision,
} from "../../data/booking-requests/booking-revision.js";
import { releaseDaySlotsData } from "../../data/venue-reservations/release-venue-slots.js";
import {
  customerSlotFailure,
  slotTransaction,
  syncDaySlot,
} from "../venue-reservations/booking-slots.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import { error } from "./booking-request-rules.js";
import {
  localClockInstant,
  localParts,
  requestedDayTimesError,
} from "./requested-day-times.js";

export async function changeRequestedDayService(
  db: Kysely<DB>,
  id: string,
  dayId: string,
  customerId: string,
  input:
    | {
        kind: "cancel" | "reschedule";
        proposedDate: string | null;
        expectedUpdatedAt: string;
      }
    | z.output<typeof requestedVenueChangeSchema>
    | z.output<typeof editDayInputSchema>,
) {
  return slotTransaction(db, customerSlotFailure, async (trx) => {
    const booking = await lockBookingRequestData(trx, id);

    if (!booking || booking.customer_id !== customerId)
      return error("Booking request not found", 404);

    const workflow = await trx
      .selectFrom("inquiry_workflows")
      .select("closed_at")
      .where("booking_request_id", "=", id)
      .where("organizer_id", "=", booking.organizer_id)
      .executeTakeFirst();

    if (
      booking.status === "cancelled" ||
      booking.status === "declined" ||
      workflow?.closed_at
    )
      return error("This request is read-only", 409);

    if (
      input.kind !== "edit_day" &&
      booking.revision !== input.expectedUpdatedAt
    )
      return error("Booking request changed. Refresh and try again", 409);

    const day = await trx
      .selectFrom("event_days")
      .select([
        "status",
        "starts_at",
        "ends_at",
        sourceDayRevision.as("revision"),
        sql<string>`event_date::text`.as("date"),
      ])
      .where("booking_request_id", "=", id)
      .where("id", "=", dayId)
      .forUpdate()
      .executeTakeFirst();

    if (!day) return error("Requested day not found", 404);

    if (input.kind === "edit_day" && day.revision !== input.expectedUpdatedAt)
      return error("Event day changed. Refresh and try again", 409);

    if (day.status !== "requested")
      return error("Only requested event days can be changed", 409);

    if (input.kind === "edit_day") {
      const days = (await listBookingEventDaysData(trx, [id])).get(id) ?? [];

      const previous = days.find((item) => item.id === dayId);

      if (!previous) return error("Requested day not found", 404);

      const result = await savePlan(
        trx,
        booking,
        { days, dayDecisions: [], bookingTimeZone: booking.time_zone },
        customerId,
        input.payload.day,
        previous,
        false,
        "requested",
        "customer",
        false,
        true,
      );

      if ("error" in result) return error(result.error, result.status);

      if ("unchanged" in result)
        return (await bookingRequestDtos(trx, [booking]))[0]!;

      await trx
        .updateTable("event_days")
        .set({ decision_at: null, decision_by: null, decision_snapshot: null })
        .where("id", "=", dayId)
        .execute();
      await outdateBookingQuotationData(trx, id);
      await syncDaySlot(trx, dayId);
      const updated = await trx
        .updateTable("booking_requests")
        .set({ updated_at: nextBookingRevision })
        .where("id", "=", id)
        .returningAll()
        .returning(bookingRevision.as("revision"))
        .executeTakeFirstOrThrow();

      return (await bookingRequestDtos(trx, [updated]))[0]!;
    }

    if (input.kind === "venue_change") {
      const days = (await listBookingEventDaysData(trx, [id])).get(id) ?? [];

      const previous = days.find((item) => item.id === dayId)!;

      const payload = input.payload;
      const plan = {
        date: previous.date,
        startsAt: previous.startsAt,
        endsAt: previous.endsAt,
        guestCount: previous.guestCount,
        setup: previous.setup,
        notes: previous.notes,
        packageId: previous.packageId,
        ...(payload.venueKind === "catalog"
          ? {
              venueId: payload.venueId,
              venueKind: (previous.packageVenueIds ?? []).includes(
                payload.venueId,
              )
                ? ("included" as const)
                : ("separate" as const),
            }
          : payload.venueKind === "customer_provided"
            ? {
                venueId: null,
                venueKind: "customer_provided" as const,
                customerVenue: payload.customerVenue,
              }
            : { venueId: null, venueKind: "help_requested" as const }),
      };
      const result = await savePlan(
        trx,
        booking,
        { days, dayDecisions: [], bookingTimeZone: booking.time_zone },
        customerId,
        plan,
        previous,
        false,
        "requested",
        "customer",
      );

      if ("error" in result) return error(result.error, result.status);

      if ("unchanged" in result)
        return (await bookingRequestDtos(trx, [booking]))[0]!;

      await outdateBookingQuotationData(trx, id);
      await syncDaySlot(trx, dayId);
      const updated = await trx
        .updateTable("booking_requests")
        .set({ updated_at: nextBookingRevision })
        .where("id", "=", id)
        .returningAll()
        .returning(bookingRevision.as("revision"))
        .executeTakeFirstOrThrow();

      return (await bookingRequestDtos(trx, [updated]))[0]!;
    }

    if (input.kind === "reschedule") {
      if (input.proposedDate === day.date)
        return error("Choose a different date", 400);

      const duplicate = await trx
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", id)
        .where("status", "=", "requested")
        .where("event_date", "=", new Date(`${input.proposedDate}T00:00:00Z`))
        .executeTakeFirst();

      if (duplicate) return error("This date is already requested", 409);
    }

    const previous = {
      date: day.date,
      startsAt: day.starts_at?.toISOString() ?? null,
      endsAt: day.ends_at?.toISOString() ?? null,
      status: day.status,
    };
    let startsAt = day.starts_at;
    let endsAt = day.ends_at;

    if (input.kind === "reschedule") {
      const offset = Date.parse(input.proposedDate!) - Date.parse(day.date);

      const move = (value: Date | null) => {
        if (!value) return null;

        const parts = localParts(value, booking.time_zone);
        const date = new Date(Date.parse(parts.date) + offset)
          .toISOString()
          .split("T")[0]!;

        if (!/^\d{4}-/.test(date) || date.startsWith("0000-")) return null;

        const moved = localClockInstant(date, parts.clock, booking.time_zone);

        if (moved) moved.setUTCMilliseconds(value.getUTCMilliseconds());

        return moved;
      };

      startsAt = move(day.starts_at);
      endsAt = move(day.ends_at);

      if ((day.starts_at && !startsAt) || (day.ends_at && !endsAt))
        return error(
          "The original times cannot be used on the new date in this time zone",
          409,
        );

      const invalid = requestedDayTimesError(
        input.proposedDate!,
        startsAt?.toISOString() ?? null,
        endsAt?.toISOString() ?? null,
        booking.time_zone,
      );

      if (invalid) return error(invalid, 400);
    }

    const status = input.kind === "cancel" ? "cancelled" : "requested";
    const current = {
      date: input.proposedDate ?? day.date,
      startsAt: startsAt?.toISOString() ?? null,
      endsAt: endsAt?.toISOString() ?? null,
      status,
    };

    if (input.kind === "cancel") await outdateEventDayQuotationData(trx, dayId);

    await trx
      .updateTable("event_days")
      .set({
        event_date: new Date(`${current.date}T00:00:00Z`),
        starts_at: startsAt,
        ends_at: endsAt,
        status,
        ...(input.kind === "cancel" && {
          decision_at: null,
          decision_by: null,
          decision_snapshot: null,
        }),
        updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
      })
      .where("id", "=", dayId)
      .execute();

    if (input.kind === "cancel")
      await releaseDaySlotsData(trx, [dayId], "day_cancelled");

    if (input.kind === "reschedule") {
      await recordDayQuotationReviews(trx, {
        bookingId: id,
        eventDayId: dayId,
        actorId: customerId,
        changes: [{ type: "schedule", previous, current }],
      });
      await outdateBookingQuotationData(trx, id);
      await syncDaySlot(trx, dayId);
    }

    const updated = await trx
      .updateTable("booking_requests")
      .set({ updated_at: nextBookingRevision })
      .where("id", "=", id)
      .returningAll()
      .returning(bookingRevision.as("revision"))
      .executeTakeFirstOrThrow();

    return (await bookingRequestDtos(trx, [updated]))[0]!;
  });
}
