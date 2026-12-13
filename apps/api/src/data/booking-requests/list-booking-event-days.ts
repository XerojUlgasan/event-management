import {
  bookingEventDaySchema,
  eventDayScopeSchema,
  eventDayStatusSchema,
  type BookingEventDay,
} from "@event-management/contracts/inquiry-workflow";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { sql, type Kysely } from "kysely";
import type { DB, Json } from "../../db/types.js";
import {
  packageDayServices,
  packageServiceIds,
} from "./package-day-services.js";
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
      .leftJoin(
        "inquiry_workflows as workflow",
        "workflow.booking_request_id",
        "b.id",
      )
      .leftJoin("packages as custom", (join) =>
        join
          .onRef("custom.custom_for_booking_request_id", "=", "b.id")
          .onRef("custom.organizer_id", "=", "b.organizer_id")
          .on("custom.package_type", "=", "custom"),
      )
      .leftJoin("packages as catalog", (join) =>
        join
          .onRef("catalog.id", "=", "b.package_id")
          .onRef("catalog.organizer_id", "=", "b.organizer_id")
          .on("catalog.package_type", "=", "catalog"),
      )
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
        "b.organizer_id",
        sql<Json | null>`coalesce(custom.canvas, catalog.canvas)`.as(
          "package_canvas",
        ),
        sql<boolean>`coalesce((workflow.details->'editedServiceDays'->>day.id::text)::boolean, exists (
            select 1 from audit_events as edit
            where edit.inquiry_workflow_booking_id = b.id
              and edit.action = 'inquiry.workflow_changed'
              and edit.metadata #>> '{request,action,kind}' = 'save_day'
              and edit.metadata #>> '{request,action,dayId}' = day.id::text
          ))`.as("services_edited"),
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

  const inclusionIds = new Map<string, Set<string>>();
  const idsByOrganizer = new Map<string, Set<string>>();

  for (const row of days) {
    if (inclusionIds.has(row.booking_request_id)) continue;

    const ids = packageServiceIds(row.package_canvas);
    inclusionIds.set(row.booking_request_id, ids);
    const organizerIds =
      idsByOrganizer.get(row.organizer_id) ?? new Set<string>();

    for (const id of ids) organizerIds.add(id);

    idsByOrganizer.set(row.organizer_id, organizerIds);
  }

  const defaultsByOrganizer = new Map(
    await Promise.all(
      [...idsByOrganizer].map(
        async ([organizerId, ids]) =>
          [
            organizerId,
            await packageDayServices(db, organizerId, [...ids]),
          ] as const,
      ),
    ),
  );

  const byBooking = new Map<string, PlanningDay[]>();

  for (const row of days) {
    const group = byBooking.get(row.booking_request_id) ?? [];
    const included = inclusionIds.get(row.booking_request_id)!;

    const services = (servicesByDay.get(row.id) ?? []).map((service) => ({
      ...service,
      included: service.serviceId !== null && included.has(service.serviceId),
    }));

    if (row.status === "requested" && !row.services_edited) {
      const assigned = new Set(services.map(({ serviceId }) => serviceId));

      const defaults = defaultsByOrganizer.get(row.organizer_id) ?? [];
      services.push(
        ...defaults.filter(
          ({ serviceId }) =>
            serviceId && included.has(serviceId) && !assigned.has(serviceId),
        ),
      );
    }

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
      services,
    });
    byBooking.set(row.booking_request_id, group);
  }

  return byBooking;
}
