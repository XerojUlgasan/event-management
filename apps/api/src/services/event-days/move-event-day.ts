import {
  dailyCapacityWarning,
  unacknowledgedAdvisories,
} from "@event-management/contracts/daily-capacity";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import {
  loadDailyCapacityAdvisories,
  venueIdsForStoredDay,
} from "../../data/booking-requests/daily-capacity.js";
import { sql, type Kysely } from "kysely";
import { createEventDayData } from "../../data/event-days/create-event-day.js";
import { endEventDayData } from "../../data/event-days/end-event-day.js";
import type { DB } from "../../db/types.js";
import {
  EventDayError,
  lockExisting,
  one,
  validateSchedule,
  type Schedule,
} from "./event-days.js";

export async function moveEventDayService(
  db: Kysely<DB>,
  id: string,
  input: Schedule & { acknowledgedDailyCapacity?: string[] },
) {
  return db.transaction().execute(async (trx) => {
    const day = await lockExisting(trx, id);
    const schedule = validateSchedule(input, day.time_zone);
    const booking = await trx
      .selectFrom("booking_requests")
      .select("organizer_id")
      .where("id", "=", day.booking_request_id)
      .executeTakeFirstOrThrow();
    const venueIds = await venueIdsForStoredDay(trx, id);

    const advisories = await loadDailyCapacityAdvisories(trx, {
      organizerId: booking.organizer_id,
      bookingId: day.booking_request_id,
      targets: venueIds.map((venueId) => ({ venueId, date: schedule.day })),
      lock: true,
      trx,
    });

    const unacknowledged = unacknowledgedAdvisories(
      advisories,
      input.acknowledgedDailyCapacity,
    );

    if (unacknowledged.length)
      throw new EventDayError(
        dailyCapacityWarning(unacknowledged[0]!),
        409,
        advisories,
      );

    const replacement = await createEventDayData(
      trx,
      day.booking_request_id,
      schedule,
    );
    // Preserve the original day and confirmation evidence. The replacement owns
    // its selections and receives no staff token or confirmation record.
    await sql`update event_days as target
      set guest_count = source.guest_count, setup = source.setup, notes = source.notes
      from event_days as source
      where target.id = ${replacement}::uuid and source.id = ${id}::uuid
        and target.booking_request_id = source.booking_request_id`.execute(trx);
    await sql`insert into event_days_venue (event_day_id, venue_id, venue_version_id, notes, added_by, excess_minutes)
      select ${replacement}::uuid, venue_id, venue_version_id, notes, added_by, excess_minutes
      from event_days_venue where event_day_id = ${id}::uuid`.execute(trx);
    await sql`insert into event_days_package (event_day_id, package_id, package_version_id, notes, added_by, addon_quantities)
      select ${replacement}::uuid, package_id, package_version_id, notes, added_by, addon_quantities
      from event_days_package where event_day_id = ${id}::uuid`.execute(trx);
    await sql`insert into event_days_services (event_day_id, service_id, service_version_id, requested_hours, requested_pax, notes, added_by)
      select ${replacement}::uuid, service_id, service_version_id, requested_hours, requested_pax, notes, added_by
      from event_days_services where event_day_id = ${id}::uuid`.execute(trx);
    await endEventDayData(trx, id, "moved", replacement);
    await touchBookingRevisionData(trx, day.booking_request_id);

    return one(trx, replacement);
  });
}
