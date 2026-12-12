import { inquiryAgreedScopeSchema } from "@event-management/contracts/inquiry-workflow";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import { listEventServicesData } from "../../data/booking-requests/list-event-services.js";
import { resolvedWorkflowScope } from "./inquiry-workflow-scope.js";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import { pesosToCentavos } from "@event-management/contracts/money";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import type { DB, BookingRequests } from "../../db/types.js";
import type { Status } from "../../controllers/booking-requests/schemas.js";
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

  const ids = rows.map((row) => row.id);

  const schedules = await listRequestedDaySchedulesData(db, ids);
  const services = await listEventServicesData(db, ids);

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
    const inquiryDetails = inquiryDetailsSchema.parse(r.inquiry_details);
    const agreedDetails = inquiryAgreedScopeSchema.parse(r.agreed_details);

    if (!r.submitted_at || !r.event_type || !r.time_zone || !r.customer_id)
      throw new Error("Expected a submitted booking request");

    const timeZone = r.time_zone;
    const pkg = r.package_id ? packages.get(r.package_id) : undefined;

    if (r.package_id && !pkg)
      throw new Error("Booking request package not found");

    const included = pkg
      ? canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))
      : new Set<string>();

    const requestedServices = (services.get(r.id) ?? []).map((service) => ({
      ...service,
      included: !!service.serviceId && included.has(service.serviceId),
    }));

    const requestedDays =
      schedules
        .get(r.id)
        ?.map(
          ({ date, startsAt, endsAt, eventDayId, operationalSchedule }) => ({
            date,
            startsAt,
            endsAt,
            ...(eventDayId && { eventDayId }),
            operationalSchedule: operationalSchedule
              ? { ...operationalSchedule, timeZone }
              : null,
          }),
        ) ?? null;

    const durationHours = requestedDays?.every(
      (day) => day.startsAt && day.endsAt,
    )
      ? requestedDays.reduce(
          (sum, day) =>
            sum + Date.parse(day.endsAt!) - Date.parse(day.startsAt!),
          0,
        ) / 3_600_000
      : null;

    const resolvedDetails = resolvedWorkflowScope(
      {
        timeZone,
        requestedDays,
        requestedServices,
        packageName: pkg?.name ?? null,
        inquiryDetails,
      },
      agreedDetails,
    );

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
      inquiryDetails,
      agreedDetails,
      resolvedDetails,
      requestedDays,
      requestedServices,
      requestedDayCount: requestedDays?.length ?? null,
      durationMode: !requestedDays
        ? null
        : requestedDays.length === 1
          ? ("one_day" as const)
          : ("multi_day" as const),
      durationHours,
      timeZone,
      status: r.status as Status,
      exceedsGuestCapacity:
        pkg != null &&
        resolvedDetails.guestCount != null &&
        resolvedDetails.guestCount > pkg.max_guests,
      submittedAt: r.submitted_at.toISOString(),
      createdAt: r.created_at.toISOString(),
      updatedAt: r.revision,
    };
  });
}
