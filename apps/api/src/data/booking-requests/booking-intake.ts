import { randomUUID } from "node:crypto";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Booking = { id: string; organizer_id: string };

export function selectBookingIntakeServices(db: Kysely<DB>) {
  return db
    .selectFrom("event_services")
    .where("added_by", "=", "customer")
    .where("event_day_id", "is", null);
}

export async function readBookingIntakeData(db: Kysely<DB>, booking: Booking) {
  const days = await db
    .selectFrom("event_days")
    .select(["id", sql<string>`day::text`.as("date")])
    .where("booking_request_id", "=", booking.id)
    .where("status", "=", "requested")
    .orderBy("day")
    .execute();
  const services = await selectBookingIntakeServices(db)
    .select(["id", "service_id", "service_name", "requested_hours", "notes"])
    .where("booking_request_id", "=", booking.id)
    .where("organizer_id", "=", booking.organizer_id)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

  return { days, services };
}

function serviceKey(id: string | null, name: string) {
  return id ?? `custom:${name.toLowerCase()}`;
}

// Only called for a new booking or its locked, unsubmitted draft. Keep the
// identities of retained days and services through corrections and promotion.
export async function writeBookingIntakeData(
  trx: Transaction<DB>,
  booking: Booking,
  dates: string[],
  services: ReviewedBookingService[],
  editingDraft: boolean,
  unavailableServiceIds: string[] = [],
) {
  const prior = editingDraft
    ? await readBookingIntakeData(trx, booking)
    : { days: [], services: [] };

  const requested = new Set(dates);

  if (requested.size !== dates.length)
    throw new Error("Duplicate requested dates");

  const removed = prior.days.filter(({ date }) => !requested.has(date));

  if (removed.length)
    await trx
      .deleteFrom("event_days")
      .where("booking_request_id", "=", booking.id)
      .where("status", "=", "requested")
      .where(
        "id",
        "in",
        removed.map(({ id }) => id),
      )
      .execute();

  for (const { date } of prior.days) requested.delete(date);

  if (requested.size)
    await trx
      .insertInto("event_days")
      .values(
        [...requested].map((day) => ({
          booking_request_id: booking.id,
          day,
          status: "requested",
          starts_at: null,
          ends_at: null,
        })),
      )
      .execute();

  const existing = new Map(
    prior.services.map((row) => [
      serviceKey(row.service_id, row.service_name),
      row.id,
    ]),
  );

  // An archived selection can still be removed or replaced in a later turn.
  // Never invent a service or silently drop one when saving unrelated edits.
  for (const id of unavailableServiceIds) existing.delete(id);

  const rows = services.map((service, index) => {
    const key = serviceKey(service.serviceId, service.name);
    const id = existing.get(key) ?? randomUUID();
    const timestamp = sql<Date>`statement_timestamp() + ${index} * interval '1 microsecond'`;
    existing.delete(key);

    return {
      id,
      booking_request_id: booking.id,
      organizer_id: booking.organizer_id,
      service_id: service.serviceId,
      service_name: service.name,
      requested_hours: service.hours,
      notes: service.notes,
      added_by: "customer",
      pricing: service.catalogPricing
        ? JSON.stringify(service.catalogPricing)
        : null,
      offer: service.offer ? JSON.stringify(service.offer) : null,
      created_at: timestamp,
      updated_at: timestamp,
    };
  });

  if (existing.size)
    await trx
      .deleteFrom("event_services")
      .where("booking_request_id", "=", booking.id)
      .where("organizer_id", "=", booking.organizer_id)
      .where("added_by", "=", "customer")
      .where("id", "in", [...existing.values()])
      .execute();

  if (rows.length)
    await trx
      .insertInto("event_services")
      .values(rows)
      .onConflict((oc) =>
        oc
          .column("id")
          .doUpdateSet((eb) => ({
            service_name: eb.ref("excluded.service_name"),
            requested_hours: eb.ref("excluded.requested_hours"),
            notes: eb.ref("excluded.notes"),
            pricing: eb.ref("excluded.pricing"),
            offer: eb.ref("excluded.offer"),
            updated_at: sql<Date>`clock_timestamp()`,
          }))
          .where("event_services.booking_request_id", "=", booking.id)
          .where("event_services.organizer_id", "=", booking.organizer_id)
          .where("event_services.added_by", "=", "customer"),
      )
      .execute();
}
