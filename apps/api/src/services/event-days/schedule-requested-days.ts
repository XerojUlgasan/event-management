import type { Kysely } from "kysely";
import { listRequestedDaySchedulesData } from "../../data/booking-requests/list-requested-day-schedules.js";
import type { ScheduleRequestedDaysInput } from "../../controllers/event-days/schedule-requested-days.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import { createEventDayData } from "../../data/event-days/create-event-day.js";
import { listEventDaysData } from "../../data/event-days/list-event-days.js";
import { lockBookingRequestData } from "../../data/event-days/lock-booking-request.js";
import type { DB } from "../../db/types.js";
import { fail, responses, validateSchedule } from "./event-days.js";

export function scheduleRequestedDaysService(
  db: Kysely<DB>,
  input: ScheduleRequestedDaysInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await lockBookingRequestData(trx, input.bookingRequestId);

    if (!booking) return fail("Booking request not found", 404);

    if (booking.status !== "accepted")
      return fail("Booking request must be accepted", 409);

    if (booking.revision !== input.expectedUpdatedAt)
      return fail("Booking request changed. Refresh and try again", 409);

    const requested = (
      await listRequestedDaySchedulesData(trx, [booking.id])
    ).get(booking.id);

    if (!requested)
      return fail("This booking uses manual event-day scheduling", 409);

    const ready = requested.flatMap((day) => {
      if (day.eventDayId || !day.startsAt || !day.endsAt) return [];

      return [
        {
          id: day.id,
          schedule: validateSchedule(
            { day: day.date, startsAt: day.startsAt, endsAt: day.endsAt },
            booking.time_zone,
          ),
        },
      ];
    });

    for (const { id, schedule } of ready)
      await createEventDayData(trx, booking.id, schedule, id);

    if (ready.length) await touchBookingRevisionData(trx, booking.id);

    return responses(trx, await listEventDaysData(trx, booking.id));
  });
}
