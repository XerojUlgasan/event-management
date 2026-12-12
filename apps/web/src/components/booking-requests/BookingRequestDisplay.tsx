import {
  inquiryTerminalState,
  type SalesMilestone,
} from "@event-management/contracts/booking-requests";
import { Badge } from "@event-management/ui";
import {
  formatClockTime,
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../lib/utils/formatting/dates";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import type {
  BookingRequest,
  BookingStatus,
} from "../../lib/data/booking-requests/requests";

export const bookingStatusLabels: Record<BookingStatus, string> = {
  under_review: "Under review",
  needs_details: "Needs details",
  accepted: "Accepted for processing",
  declined: "Declined",
  cancelled: "Cancelled",
};

export function bookingDateTime(value: string | null, timeZone: string) {
  if (!value) return "To be confirmed";

  try {
    return formatEnPhDateTime(new Date(value), timeZone);
  } catch {
    return "To be confirmed";
  }
}

export function bookingDate(value: string | null) {
  if (!value) return "To be confirmed";

  const date = new Date(`${value}T00:00:00Z`);

  return Number.isNaN(date.getTime())
    ? "To be confirmed"
    : formatEnPhDate(date, "UTC");
}

export function bookingRequestLabel(
  eventType: string | null,
  date: string | null,
) {
  const name = eventType?.trim() || "Event inquiry";

  return date ? `${name} · ${bookingDate(date)}` : name;
}

export function BookingStatusBadge({
  status,
  milestone,
}: {
  status: BookingStatus;
  milestone?: SalesMilestone | null;
}) {
  const terminal = inquiryTerminalState({ status, salesMilestone: milestone });

  if (terminal === "confirmed")
    return <Badge tone="success">Booking confirmed</Badge>;

  if (terminal === "closed") return <Badge tone="info">Inquiry closed</Badge>;

  if (terminal)
    return <Badge tone="danger">{bookingStatusLabels[terminal]}</Badge>;

  if (milestone === "quote_sent") return <Badge tone="info">Quote sent</Badge>;

  return (
    <Badge tone={status === "accepted" ? "success" : "warning"}>
      {bookingStatusLabels[status]}
    </Badge>
  );
}

export function requestedSummary(item: BookingRequest) {
  const days = item.requestedDays;

  if (!days?.length)
    return item.inquiryDetails.dateFlexible
      ? "Flexible date"
      : "Date not provided";

  return `${bookingDate(days[0].date)}${days.length > 1 ? ` + ${days.length - 1} more` : ""}`;
}

export function OperationalSchedule({
  day,
}: {
  day: NonNullable<BookingRequest["requestedDays"]>[number];
}) {
  const schedule = day.operationalSchedule;

  if (!schedule) return <span>Not scheduled</span>;

  const moved = day.eventDayId && schedule.id !== day.eventDayId;
  const status =
    schedule.status === "cancelled"
      ? "Cancelled"
      : schedule.status === "scheduled"
        ? "Scheduled"
        : schedule.status;

  return (
    <span>
      {moved ? `Moved · ${status}` : status} ·{" "}
      {bookingDateTime(schedule.startsAt, schedule.timeZone)} –{" "}
      {bookingDateTime(schedule.endsAt, schedule.timeZone)} ({schedule.timeZone}
      )
    </span>
  );
}

export function CurrentPackage({ booking }: { booking: BookingRequest }) {
  return (
    <>
      {booking.packageName && booking.packagePrice && (
        <p className="booking-details-note">
          Current package · {booking.packageName} ·{" "}
          {formatPesosFromMinor(booking.packagePrice.amountMinor)}
          {booking.packageMaxGuests != null &&
            ` · up to ${booking.packageMaxGuests} guests`}
        </p>
      )}
      <CapacityNotice booking={booking} />
    </>
  );
}

export function CapacityNotice({ booking }: { booking: BookingRequest }) {
  if (!booking.exceedsGuestCapacity) return null;

  return (
    <p className="booking-details-note">
      The guest count exceeds the selected package’s capacity
      {booking.packageMaxGuests != null && ` of ${booking.packageMaxGuests}`}.
    </p>
  );
}

const agreementLabels = {
  eventDate: "Date",
  startTime: "Start",
  endTime: "End",
  timeZone: "Time zone",
  guestCount: "Guest count",
  venue: "Venue",
  setupWindow: "Setup window",
  commitments: "Commitments",
  packageName: "Package",
  services: "Services",
  budget: "Budget",
} satisfies Record<keyof BookingRequest["agreedDetails"], string>;

export function ScopeFields({
  scope,
  servicesLabel = "Services",
  requestedDates,
}: {
  servicesLabel?: string;
  requestedDates?: string;
  scope: BookingRequest["agreedDetails"];
}) {
  return (Object.keys(agreementLabels) as (keyof typeof agreementLabels)[]).map(
    (key) => {
      if (key === "eventDate" && requestedDates)
        return (
          <div key={key}>
            <dt>Requested dates</dt>
            <dd>{requestedDates}</dd>
          </div>
        );

      const value = scope[key];

      if (value === undefined) return null;

      const label =
        value === null
          ? "Not provided"
          : key === "eventDate"
            ? bookingDate(String(value))
            : key === "startTime" || key === "endTime"
              ? formatClockTime(String(value))
              : value;

      return (
        <div key={key}>
          <dt>{key === "services" ? servicesLabel : agreementLabels[key]}</dt>
          <dd>{label}</dd>
        </div>
      );
    },
  );
}

export function AgreedDetails({
  booking,
  className,
}: {
  booking: BookingRequest;
  className?: string;
}) {
  if (!Object.keys(booking.agreedDetails).length) return null;

  return (
    <section className="booking-agreement">
      <h3>Agreed details</h3>
      <dl className={className}>
        <ScopeFields scope={booking.agreedDetails} />
      </dl>
    </section>
  );
}
