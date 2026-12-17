import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Kysely } from "kysely";
import type { DB } from "../../src/db/types.js";
import type { InquiryDetails } from "@event-management/contracts/organizer-inquiry";

export function submittedInquiry(
  overrides: Partial<InquiryDetails> = {},
): InquiryDetails {
  return {
    contact: { name: "Customer", phoneNumber: "09123456789" },
    guestCount: null,
    dateFlexible: false,
    datePreference: null,
    package: null,
    venue: null,
    venueMode: null,
    venuePreference: null,
    notes: null,
    budget: null,
    ...overrides,
  };
}

export async function submitFixtureWithPackage(
  db: Kysely<DB>,
  customerId: string,
  packageId: string,
) {
  return db.transaction().execute(async (trx) => {
    const selected = await trx
      .selectFrom("packages")
      .select("organizer_id")
      .where("id", "=", packageId)
      .executeTakeFirstOrThrow();
    const submittedAt = new Date();
    const booking = await trx
      .insertInto("booking_requests")
      .values({
        organizer_id: selected.organizer_id,
        customer_id: customerId,
        contact_name: "Customer",
        phone_number: "09123456789",
        event_type: "Wedding",
        time_zone: "Asia/Manila",
        submitted_at: submittedAt,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const day = await trx
      .insertInto("event_days")
      .values({
        booking_request_id: booking.id,
        event_date: "2099-06-01",
        guest_count: 40,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("event_days_package")
      .values({
        event_day_id: day.id,
        package_id: packageId,
        added_by: "customer",
        notes: null,
      })
      .execute();
    await trx
      .insertInto("audit_events")
      .values({
        organizer_id: selected.organizer_id,
        entity_id: booking.id,
        entity_type: "booking_request",
        actor_id: customerId,
        action: "booking_request.submitted_manual",
        created_at: submittedAt,
      })
      .execute();
    return booking;
  });
}

// Rows inserted in a single transaction can share a timestamp.
export function serviceById<T extends { serviceId: string | null }>(
  rows: readonly T[],
  serviceId: string,
): T {
  const row = rows.find((item) => item.serviceId === serviceId);

  assert.ok(row, `Missing service ${serviceId}`);

  return row;
}

// Directly inserted submitted bookings need the same server-side evidence as intake.
export async function recordSubmissionAudit(pool: Pool, bookingId: string) {
  const result = await pool.query(
    `insert into audit_events (organizer_id, entity_type, entity_id, actor_id, action, created_at)
     select organizer_id, 'booking_request', id, customer_id,
       'booking_request.submitted_storefront', submitted_at
     from booking_requests
     where id = $1 and customer_id is not null and submitted_at is not null`,
    [bookingId],
  );
  assert.equal(
    result.rowCount,
    1,
    "Submitted fixture must have a customer and timestamp",
  );
}
