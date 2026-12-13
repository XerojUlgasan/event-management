import {
  reviewedServiceSchema,
  type ReviewedBookingService,
} from "@event-management/contracts/booking-draft";
import type { Kysely, Selectable } from "kysely";
import type { DB, EventServices } from "../../db/types.js";

export function eventServiceDto(row: Selectable<EventServices>) {
  return reviewedServiceSchema.parse({
    id: row.id,
    serviceId: row.service_id,
    name: row.service_name,
    hours: row.requested_hours == null ? null : Number(row.requested_hours),
    notes: row.notes,
    updatedAt: row.updated_at.toISOString(),
    included: false,
    ...(row.pricing && { catalogPricing: row.pricing }),
    ...(row.offer && { offer: row.offer }),
    ...(row.added_by === "organizer" && { origin: "admin" }),
  });
}

// These are unassigned intake preferences and authorized booking-wide offers.
export async function listEventServicesData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const rows = await db
    .selectFrom("event_services")
    .selectAll()
    .where("booking_request_id", "in", bookingIds)
    .where("event_day_id", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

  const services = new Map<string, ReviewedBookingService[]>();

  for (const row of rows) {
    const group = services.get(row.booking_request_id) ?? [];
    group.push(eventServiceDto(row));
    services.set(row.booking_request_id, group);
  }

  return services;
}
