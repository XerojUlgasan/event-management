import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import {
  inquiryDetailsSchema,
  type InquiryDetails,
} from "@event-management/contracts/organizer-inquiry";
import type { DB } from "../../src/db/types.js";
import { testOrganizerId } from "../helpers/test-organizer.js";

export function inquiryFixture(overrides: Partial<InquiryDetails> = {}) {
  return JSON.stringify(
    inquiryDetailsSchema.parse({
      contact: { name: "Fixture", phoneNumber: "09123456789" },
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
    }),
  );
}

export async function addBookingServices(
  db: Kysely<DB>,
  bookingId: string,
  services: Pick<ReviewedBookingService, "name" | "offer">[],
) {
  for (const { name, offer } of services) {
    const serviceId = offer ? randomUUID() : null;

    if (serviceId)
      await db
        .insertInto("services")
        .values({
          id: serviceId,
          name,
          slug: `service-${serviceId}`,
          description: name,
          organizer_id: testOrganizerId,
        })
        .execute();

    await db
      .insertInto("event_services")
      .values({
        organizer_id: testOrganizerId,
        booking_request_id: bookingId,
        service_id: serviceId,
        service_name: name,
        added_by: "customer",
        offer: offer ? JSON.stringify(offer) : null,
        created_at: sql<Date>`clock_timestamp()`,
      })
      .execute();
  }
}
