import {
  bookingEventDaySchema,
  bookingDayServiceSchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";
import type { DB } from "../../db/types.js";

export type PlanningDay = BookingEventDay;

export const publicEventDay = (day: PlanningDay) =>
  bookingEventDaySchema.parse(day);

export const quotedEventDay = publicEventDay;

const confirmedSelectionsSchema = z.object({
  selections: bookingEventDaySchema
    .pick({ packageName: true, packageMaxGuests: true, venueName: true })
    .extend({
      services: z.array(
        bookingDayServiceSchema.pick({
          serviceId: true,
          name: true,
          included: true,
        }),
      ),
    }),
});

export async function listBookingEventDaysData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const result = new Map<string, PlanningDay[]>();

  if (!bookingIds.length) return result;

  const days = await db
    .selectFrom("event_days as d")
    .innerJoin("booking_requests as b", "b.id", "d.booking_request_id")
    .leftJoin("event_days_venue as dv", "dv.event_day_id", "d.id")
    .leftJoin("venues as v", "v.id", "dv.venue_id")
    .leftJoin("event_days_package as dp", "dp.event_day_id", "d.id")
    .leftJoin("packages as p", "p.id", "dp.package_id")
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("inquiry_event_briefs as history")
          .select("history.rule_snapshot")
          .whereRef("history.event_day_id", "=", "d.id")
          .orderBy("history.confirmed_at", "desc")
          .orderBy("history.id", "desc")
          .limit(1)
          .as("brief"),
      (join) => join.onTrue(),
    )
    .select([
      "d.id",
      "d.booking_request_id",
      sql<string>`d.event_date::text`.as("date"),
      "d.starts_at",
      "d.ends_at",
      "d.guest_count",
      "d.setup",
      "d.notes",
      "d.status",
      "d.decline_reason",
      "d.replacement_event_day_id",
      "d.updated_at",
      "b.time_zone",
      "dv.venue_id",
      "v.name as venue_name",
      "dp.package_id",
      "p.name as package_name",
      "p.max_guests as package_max_guests",
      "p.contents",
      "brief.rule_snapshot",
    ])
    .where("d.booking_request_id", "in", bookingIds)
    .orderBy("d.event_date")
    .orderBy("d.created_at")
    .orderBy("d.id")
    .execute();

  const assignments = days.length
    ? await db
        .selectFrom("event_days_services as ds")
        .innerJoin("services as s", "s.id", "ds.service_id")
        .select([
          "ds.event_day_id",
          "ds.service_id",
          "ds.requested_hours",
          "ds.requested_pax",
          "ds.notes",
          "s.name",
        ])
        .where(
          "ds.event_day_id",
          "in",
          days.map((day) => day.id),
        )
        .orderBy("ds.created_at")
        .orderBy("ds.id")
        .execute()
    : [];

  for (const row of days) {
    const snapshot = confirmedSelectionsSchema.safeParse(row.rule_snapshot);
    const selections = snapshot.success ? snapshot.data.selections : undefined;

    const confirmedServices = new Map(
      selections?.services.map((service) => [service.serviceId, service]),
    );

    const contents = packageContentsSchema.safeParse(row.contents);

    const included = new Set(
      (contents.success ? contents.data.inclusions : []).flatMap((item) =>
        item.type === "service" ? [item.service_id.toLowerCase()] : [],
      ),
    );

    const day = bookingEventDaySchema.parse({
      id: row.id,
      date: row.date,
      startsAt: row.starts_at?.toISOString() ?? null,
      endsAt: row.ends_at?.toISOString() ?? null,
      endDate:
        row.ends_at && row.time_zone
          ? calendarDateInTimeZone(row.ends_at, row.time_zone)
          : null,
      guestCount: row.guest_count,
      setup: row.setup,
      notes: row.notes,
      status: row.status,
      declineReason: row.decline_reason,
      venueId: row.venue_id,
      venueName: selections ? selections.venueName : row.venue_name,
      packageId: row.package_id,
      packageName: selections ? selections.packageName : row.package_name,
      packageMaxGuests: selections
        ? selections.packageMaxGuests
        : row.package_max_guests,
      replacementEventDayId: row.replacement_event_day_id,
      updatedAt: row.updated_at.toISOString(),
      services: assignments
        .filter((service) => service.event_day_id === row.id)
        .map((service) => ({
          serviceId: service.service_id,
          name: confirmedServices.get(service.service_id)?.name ?? service.name,
          requestedHours:
            service.requested_hours == null
              ? null
              : Number(service.requested_hours),
          requestedPax: service.requested_pax,
          notes: service.notes,
          included:
            confirmedServices.get(service.service_id)?.included ??
            included.has(service.service_id),
        })),
    });

    const group = result.get(row.booking_request_id) ?? [];
    group.push(day);
    result.set(row.booking_request_id, group);
  }

  return result;
}
