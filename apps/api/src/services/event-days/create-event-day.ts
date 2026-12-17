import { listEventDaysData } from "../../data/event-days/list-event-days.js";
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

    if (booking.status !== "accepted")
      return fail("Booking request must be accepted", 409);

    const schedule = validateSchedule(input, booking.time_zone);

    const scheduledDays = await listEventDaysData(trx, bookingId);

    const existing = scheduledDays.find(
      (day) =>
        day.status === "scheduled" &&
        day.starts_at.getTime() === Date.parse(schedule.startsAt) &&
        day.ends_at.getTime() === Date.parse(schedule.endsAt),
    );

    if (existing) return one(trx, existing.id);

    const plannedDay = await trx
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", bookingId)
      .limit(1)
      .executeTakeFirst();

    if (plannedDay)
      return fail("Confirm the requested day in the organizer workspace", 409);

    await touchBookingRevisionData(trx, bookingId);

    return one(trx, await createEventDayData(trx, bookingId, schedule));
  });
}
