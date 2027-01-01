import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import type { DB, BookingRequests } from "../../db/types.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";

type Database = Kysely<DB> | Transaction<DB>;

export function hidePrivateDayNotes(day: BookingEventDay): BookingEventDay {
  return {
    ...day,
    notes: null,
    services: day.services.map((service) => ({ ...service, notes: null })),
  };
}

export function redactVenueDetails(day: BookingEventDay): BookingEventDay {
  return { ...day, customerVenue: null };
}

// Expects booking_requests as b and the optional inquiry_workflows row as w.
export const bookingMilestone = sql<
  "booking_confirmed" | "inquiry_closed" | "quote_sent" | null
>`case
      when exists (select 1 from inquiry_event_briefs brief where brief.booking_request_id = b.id and brief.confirmed_at is not null) then 'booking_confirmed'
      when b.status in ('declined', 'cancelled') then null
      when w.closed_at is not null then 'inquiry_closed'
      when exists (select 1 from booking_quotations q where q.booking_request_id=b.id and q.sent_at is not null) then 'quote_sent'
      end`;

export async function bookingRequestDtos(
  db: Database,
  rows: (Selectable<BookingRequests> & { revision: string })[],
  includePrivateDayNotes = false,
) {
  if (!rows.length) return [];

  const organizers = new Map(
    (
      await db
        .selectFrom("organizers")
        .select(["id", "name"])
        .where("id", "in", [...new Set(rows.map((row) => row.organizer_id))])
        .execute()
    ).map((row) => [row.id, row.name]),
  );

  const days = await listBookingEventDaysData(
    db,
    rows.map((row) => row.id),
  );

  const milestones = await db
    .selectFrom("booking_requests as b")
    .leftJoin("inquiry_workflows as w", "w.booking_request_id", "b.id")
    .select(["b.id", bookingMilestone.as("milestone")])
    .where(
      "b.id",
      "in",
      rows.map((row) => row.id),
    )
    .execute();

  const byId = new Map(milestones.map((row) => [row.id, row.milestone]));

  return rows.map((row) => {
    if (
      !row.submitted_at ||
      !row.event_type ||
      !row.time_zone ||
      !row.contact_name ||
      !row.phone_number
    )
      throw new Error("Expected a submitted booking request");

    const eventDays = days.get(row.id) ?? [];

    return {
      id: row.id,
      organizerId: row.organizer_id,
      organizerName: organizers.get(row.organizer_id) ?? null,
      customerId: row.customer_id,
      eventType: row.event_type,
      timeZone: row.time_zone,
      inquiryDetails: inquiryDetailsSchema.parse({
        contact: { name: row.contact_name, phoneNumber: row.phone_number },
        notes: row.notes,
        budget: row.budget,
      }),
      eventDays: includePrivateDayNotes
        ? eventDays
        : eventDays.map(hidePrivateDayNotes),
      salesMilestone: byId.get(row.id) ?? null,
      status: row.status,
      submittedAt: row.submitted_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.revision,
    };
  });
}
