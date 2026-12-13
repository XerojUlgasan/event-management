import {
  bookingEventDaySchema,
  eventDayScopeSchema,
  eventDayStatusSchema,
  type BookingEventDay,
} from "@event-management/contracts/inquiry-workflow";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { eventServiceDto } from "./list-event-services.js";

export type PlanningDay = Omit<BookingEventDay, "services"> & {
  services: ReviewedBookingService[];
};

export function publicEventDay(day: PlanningDay) {
  return bookingEventDaySchema.parse(day);
}

export function quotedEventDay(day: PlanningDay) {
  return eventDayScopeSchema.parse(day);
}

export async function listBookingEventDaysData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const [days, assignments] = await Promise.all([
    db
      .selectFrom("event_days as day")
      .innerJoin("booking_requests as b", "b.id", "day.booking_request_id")
      .select([
        "day.id",
        "day.booking_request_id",
        sql<string>`day.day::text`.as("date"),
        "day.starts_at",
        "day.ends_at",
        "day.status",
        "day.venue_id",
        "day.venue_name",
        "day.venue_details",
        "day.setup",
        "day.replacement_event_day_id",
        "b.time_zone",
      ])
      .where("day.booking_request_id", "in", bookingIds)
      .orderBy("day.day")
      .orderBy("day.starts_at")
      .orderBy("day.id")
      .execute(),
    db
      .selectFrom("event_services")
      .selectAll()
      .where("booking_request_id", "in", bookingIds)
      .where("event_day_id", "is not", null)
      .orderBy("service_name")
      .orderBy("id")
      .execute(),
  ]);

  const servicesByDay = new Map<string, ReviewedBookingService[]>();

  for (const assignment of assignments) {
    const dayId = assignment.event_day_id!;
    const services = servicesByDay.get(dayId) ?? [];
    services.push(eventServiceDto(assignment));
    servicesByDay.set(dayId, services);
  }

  const byBooking = new Map<string, PlanningDay[]>();

  for (const row of days) {
    const group = byBooking.get(row.booking_request_id) ?? [];
    group.push({
      id: row.id,
      date: row.date,
      startsAt: row.starts_at?.toISOString() ?? null,
      endsAt: row.ends_at?.toISOString() ?? null,
      endDate:
        row.ends_at && row.time_zone
          ? calendarDateInTimeZone(row.ends_at, row.time_zone)
          : null,
      status: eventDayStatusSchema.parse(row.status),
      venueId: row.venue_id,
      venueName: row.venue_name,
      venueDetails: row.venue_details,
      setup: row.setup,
      replacementEventDayId: row.replacement_event_day_id,
      services: servicesByDay.get(row.id) ?? [],
    });
    byBooking.set(row.booking_request_id, group);
  }

  return byBooking;
}
