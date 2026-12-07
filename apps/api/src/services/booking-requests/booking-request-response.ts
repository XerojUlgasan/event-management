import { reviewedServiceSchema } from "@event-management/contracts/booking-draft";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import { pesosToCentavos } from "@event-management/contracts/money";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import type { DB, BookingRequests } from "../../db/types.js";
import type { BookingEstimatedDuration } from "@event-management/contracts/limits/booking-requests";
import type { Status } from "../../controllers/booking-requests/schemas.js";
import { requestedDaysSchema } from "../../controllers/booking-requests/schemas.js";
import { listRequestedDaySchedulesData } from "../../data/booking-requests/list-requested-day-schedules.js";
import { listBookingPackagesData } from "../../data/booking-requests/list-booking-packages.js";

type Database = Kysely<DB> | Transaction<DB>;

export async function bookingRequestDtos(
  db: Database,
  rows: (Selectable<BookingRequests> & { revision: string })[],
) {
  if (!rows.length) return [];

  const organizers = new Map(
    (
      await db
        .selectFrom("organizers")
        .select(["id", "name"])
        .where("id", "in", [...new Set(rows.map((row) => row.organizer_id))])
        .execute()
    ).map((organizer) => [organizer.id, organizer.name]),
  );

  const packages = new Map(
    (
      await listBookingPackagesData(db, [
        ...new Set(rows.flatMap((r) => (r.package_id ? [r.package_id] : []))),
      ])
    ).map((pkg) => [pkg.id, pkg]),
  );

  const schedules = new Map(
    (
      await listRequestedDaySchedulesData(
        db,
        rows.map((r) => r.id),
      )
    ).map((day) => [day.id, day]),
  );

  const milestones = await db
    .selectFrom("booking_requests as b")
    .leftJoin("inquiry_workflows as w", "w.booking_request_id", "b.id")
    .leftJoin(
      "inquiry_event_briefs as brief",
      "brief.booking_request_id",
      "b.id",
    )
    .select([
      "b.id",
      sql<"booking_confirmed" | "inquiry_closed" | "quote_sent" | null>`case
      when brief.confirmed_at is not null then 'booking_confirmed'
      when b.status in ('declined', 'cancelled') then null
      when w.closed_at is not null then 'inquiry_closed'
      when exists (select 1 from quotations q where q.booking_request_id=b.id and q.sent_at is not null and q.status <> 'draft') then 'quote_sent'
      end`.as("milestone"),
    ])
    .where(
      "b.id",
      "in",
      rows.map((row) => row.id),
    )
    .execute();

  const publicMilestones = new Map(
    milestones.map((row) => [row.id, row.milestone]),
  );

  return rows.map((r) => {
    const inquiryDetails =
      r.inquiry_details == null
        ? null
        : inquiryDetailsSchema.parse(r.inquiry_details);
    const contactName = inquiryDetails
      ? inquiryDetails.contact.name
      : r.contact_name;
    const phoneNumber = inquiryDetails
      ? inquiryDetails.contact.phoneNumber
      : r.phone_number;

    if (
      !r.submitted_at ||
      r.event_type == null ||
      r.time_zone == null ||
      r.customer_id == null ||
      contactName == null ||
      phoneNumber == null
    )
      throw new Error("Expected a submitted booking request");

    const timeZone = r.time_zone;
    const pkg = r.package_id ? packages.get(r.package_id) : undefined;

    if (r.package_id && !pkg)
      throw new Error("Booking request package not found");

    const days =
      r.requested_days === null
        ? null
        : requestedDaysSchema.parse(r.requested_days);

    return {
      id: r.id,
      reference: r.reference,
      organizerId: r.organizer_id,
      salesMilestone: publicMilestones.get(r.id) ?? null,
      organizerName: organizers.get(r.organizer_id) ?? null,
      customerId: r.customer_id,
      packageId: r.package_id,
      packagePrice: pkg
        ? {
            kind: "fixed" as const,
            currency: "PHP" as const,
            amountMinor: pesosToCentavos(pkg.price),
          }
        : null,
      packageMaxGuests: pkg?.max_guests ?? null,
      packageName: pkg?.name ?? null,
      eventType: r.event_type,
      preferredDate: r.preferred_date,
      inquiryDetails,
      requestedDays:
        days?.map((day) => {
          let schedule = day.eventDayId
            ? schedules.get(day.eventDayId)
            : undefined;
          const visited = new Set<string>();

          while (
            schedule?.replacement_event_day_id &&
            !visited.has(schedule.id)
          ) {
            visited.add(schedule.id);
            const replacement = schedules.get(
              schedule.replacement_event_day_id,
            );

            if (!replacement || replacement.booking_request_id !== r.id) break;

            schedule = replacement;
          }

          return {
            ...day,
            operationalSchedule:
              schedule && schedule.booking_request_id === r.id
                ? {
                    id: schedule.id,
                    day: schedule.day,
                    startsAt: schedule.starts_at.toISOString(),
                    endsAt: schedule.ends_at.toISOString(),
                    timeZone,
                    status: schedule.status,
                  }
                : null,
          };
        }) ?? null,
      durationMode:
        days === null
          ? null
          : days.length === 1
            ? ("one_day" as const)
            : ("multi_day" as const),
      requestedDayCount: days?.length ?? null,
      estimatedDuration: r.estimated_duration as BookingEstimatedDuration,
      estimatedDurationDays: r.estimated_duration_days,
      startsAt: r.starts_at?.toISOString() ?? null,
      endsAt: r.ends_at?.toISOString() ?? null,
      timeZone,
      guestCount: r.guest_count,
      contactName,
      phoneNumber,
      preferredVenueLocation: inquiryDetails
        ? inquiryDetails.venueDetails
        : r.preferred_venue_location,
      specialRequests: inquiryDetails
        ? inquiryDetails.notes
        : r.special_requests,
      requestedServices: reviewedServiceSchema
        .array()
        .parse(r.requested_services ?? []),
      budget: inquiryDetails ? inquiryDetails.budget : r.budget,
      status: r.status as Status,
      outOfRange: r.out_of_range,
      submittedAt: r.submitted_at.toISOString(),
      createdAt: r.created_at.toISOString(),
      updatedAt: r.revision,
    };
  });
}
