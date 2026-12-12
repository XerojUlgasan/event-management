import {
  reviewedServiceSchema,
  type ReviewedBookingService,
} from "@event-management/contracts/booking-draft";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// Booking-owned names and pricing survive later catalog edits.
export async function listEventServicesData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const rows = await db
    .selectFrom("event_services")
    .selectAll()
    .where("booking_request_id", "in", bookingIds)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

  const services = new Map<string, ReviewedBookingService[]>();

  for (const row of rows) {
    const group = services.get(row.booking_request_id) ?? [];
    group.push(
      reviewedServiceSchema.parse({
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
      }),
    );
    services.set(row.booking_request_id, group);
  }

  return services;
}
