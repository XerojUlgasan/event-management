import assert from "node:assert/strict";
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
