import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import type { DB, Json } from "../../db/types.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";

export function packageServiceIds(canvas: Json | null | undefined) {
  return canvas
    ? canvasServiceIds(storedSectionsSchema.parse(canvas))
    : new Set<string>();
}

export async function packageDayServices(
  db: Kysely<DB>,
  organizerId: string,
  ids: string[],
): Promise<ReviewedBookingService[]> {
  if (!ids.length) return [];

  const rows = await db
    .selectFrom("services")
    .select(["id", "name", "updated_at"])
    .where("organizer_id", "=", organizerId)
    .where("id", "in", ids)
    .where("archived_at", "is", null)
    .orderBy("name")
    .orderBy("id")
    .execute();

  return rows.map((row) => ({
    serviceId: row.id,
    name: row.name,
    hours: null,
    notes: null,
    included: true,
    updatedAt: row.updated_at.toISOString(),
    origin: "admin",
  }));
}

// Record the first explicit save, including when all default services were removed.
export async function recordDayServiceEdits(
  db: Kysely<DB>,
  booking: { id: string; organizer_id: string },
  dayId: string,
  edited: boolean,
) {
  await db
    .insertInto("inquiry_workflows")
    .values({
      booking_request_id: booking.id,
      organizer_id: booking.organizer_id,
      details: JSON.stringify({ editedServiceDays: { [dayId]: edited } }),
    })
    .onConflict((oc) =>
      oc.column("booking_request_id").doUpdateSet({
        details: sql`jsonb_set(
        inquiry_workflows.details,
        '{editedServiceDays}',
        coalesce(inquiry_workflows.details->'editedServiceDays', '{}'::jsonb) ||
          jsonb_build_object(${dayId}::text, ${edited}::boolean)
      )`,
      }),
    )
    .execute();
}

export async function removeDayServiceEdits(
  db: Kysely<DB>,
  bookingId: string,
  dayId: string,
) {
  await db
    .updateTable("inquiry_workflows")
    .set({
      details: sql`details #- ARRAY['editedServiceDays', ${dayId}::text]`,
    })
    .where("booking_request_id", "=", bookingId)
    .execute();
}

export async function savePackageDayDefaults(
  db: Kysely<DB>,
  booking: { id: string; organizer_id: string },
  days: { id: string; services: ReviewedBookingService[] }[],
) {
  const defaults = days.flatMap((day) =>
    day.services.flatMap((service) =>
      service.included && !service.id
        ? [
            {
              organizer_id: booking.organizer_id,
              booking_request_id: booking.id,
              event_day_id: day.id,
              service_id: service.serviceId,
              service_name: service.name,
              added_by: "organizer",
            },
          ]
        : [],
    ),
  );

  if (defaults.length)
    await db.insertInto("event_services").values(defaults).execute();
}
