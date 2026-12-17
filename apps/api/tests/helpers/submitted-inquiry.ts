import assert from "node:assert/strict";
import type { Pool } from "pg";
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
