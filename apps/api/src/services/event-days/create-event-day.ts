import { listEventDaysData } from "../../data/event-days/list-event-days.js";
import { listRequestedDaySchedulesData } from "../../data/booking-requests/list-requested-day-schedules.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import type { Kysely } from "kysely";
import { lockBookingRequestData } from "../../data/event-days/lock-booking-request.js";
import { createEventDayData } from "../../data/event-days/create-event-day.js";
import type { DB } from "../../db/types.js";
import { fail, one, validateSchedule, type Schedule } from "./event-days.js";

export async function createEventDayService(
  db: Kysely<DB>,
  bookingId: string,
  input: Schedule,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await lockBookingRequestData(trx, bookingId);

    if (!booking) return fail("Booking request not found", 404);

    if (
      booking.submission_key ||
      (await trx
        .selectFrom("inquiry_event_briefs")
        .select("booking_request_id")
        .where("booking_request_id", "=", booking.id)
        .executeTakeFirst())
    )
      return fail(
        "Confirm the booking in the organizer workspace to schedule event days",
        409,
      );

    if (booking.status !== "accepted")
      return fail("Booking request must be accepted", 409);

    if ((await listRequestedDaySchedulesData(trx, [bookingId])).has(bookingId))
      return fail("This booking uses requested days for scheduling", 409);

    const schedule = validateSchedule(input, booking.time_zone);

    const existing = (await listEventDaysData(trx, bookingId)).find(
      (day) =>
        day.status === "scheduled" &&
        day.starts_at.getTime() === Date.parse(schedule.startsAt) &&
        day.ends_at.getTime() === Date.parse(schedule.endsAt),
    );

    if (existing) return one(trx, existing.id);

    await touchBookingRevisionData(trx, bookingId);

    return one(trx, await createEventDayData(trx, bookingId, schedule));
  });
}
