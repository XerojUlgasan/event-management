import {
  inquiryTerminalState,
  type SalesMilestone,
} from "@event-management/contracts/booking-requests";
import type {
  BookingEventDay,
  EventDayStatus,
} from "@event-management/contracts/inquiry-workflow";
import { Badge, type BadgeTone } from "@event-management/ui";
import type { ReactNode } from "react";
import {
  formatClockTime,
  formatEnPh,
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../lib/utils/formatting/dates";
import { localInput } from "../../lib/utils/event-days/event-day-time";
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

export const bookingEventDayStatusLabels: Record<EventDayStatus, string> = {
  requested: "Requested",
  scheduled: "Scheduled",
  postponed: "Postponed",
  moved: "Moved",
  cancelled: "Cancelled",
};

const eventDayTones: Record<EventDayStatus, BadgeTone> = {
  requested: "neutral",
  scheduled: "success",
  postponed: "warning",
  moved: "info",
  cancelled: "danger",
};

export function bookingEventDayTime(day: BookingEventDay, timeZone: string) {
  if (!day.startsAt || !day.endsAt) return "Time to be arranged";

  const time = (value: string) => {
    const local = localInput(value, timeZone);

    return local.slice(0, 10) === day.date
      ? formatClockTime(local.slice(11))
      : bookingDateTime(value, timeZone);
  };

  return `${time(day.startsAt)} to ${time(day.endsAt)}`;
}

export function BookingEventDate({
  date,
  fallback = "To be confirmed",
  children,
}: {
  date: string | null;
  fallback?: string;
  children?: ReactNode;
}) {
  const civil = date ? new Date(`${date}T00:00:00Z`) : null;
  const valid = civil && !Number.isNaN(civil.getTime());

  return (
    <div className="booking-overview-date">
      {valid && (
        <time dateTime={date ?? undefined} aria-hidden="true">
          <span>{formatEnPh(civil, { month: "short", timeZone: "UTC" })}</span>
          <strong>{civil.getUTCDate()}</strong>
        </time>
      )}
      <div>
        <h4>
          {valid
            ? formatEnPh(civil, { dateStyle: "full", timeZone: "UTC" })
            : fallback}
        </h4>
        {children}
      </div>
    </div>
  );
}

export function BookingEventDays({
  days,
  timeZone,
  renderActions,
  selectedDayId,
}: {
  days: BookingEventDay[];
  timeZone: string;
  renderActions?: (day: BookingEventDay) => ReactNode;
  selectedDayId?: string;
}) {
  const byId = new Map(days.map((day) => [day.id, day]));

  const visibleDays = selectedDayId
    ? days.filter(({ id }) => id === selectedDayId)
    : days;

  return visibleDays.map((day) => {
    const replacement = day.replacementEventDayId
      ? byId.get(day.replacementEventDayId)
      : undefined;

    return (
      <article className="requested-day" key={day.id}>
        <div className="requested-day-heading">
          <BookingEventDate date={day.date}>
            <p>{bookingEventDayTime(day, timeZone)}</p>
          </BookingEventDate>
          <Badge tone={eventDayTones[day.status]}>
            {bookingEventDayStatusLabels[day.status]}
          </Badge>
        </div>
        {replacement && (
          <p className="requested-day-operational">
            Replacement date · {bookingDate(replacement.date)}
          </p>
        )}
        {(day.venueName ||
          day.venueDetails ||
          day.setup ||
          day.services.length > 0) && (
          <dl className="booking-day-arrangements">
            {(day.venueName || day.venueDetails) && (
              <div>
                <dt>Venue</dt>
                <dd>
                  {[day.venueName, day.venueDetails]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </div>
            )}
            {day.setup && (
              <div>
                <dt>Setup</dt>
                <dd>{day.setup}</dd>
              </div>
            )}
            {day.services.length > 0 && (
              <div>
                <dt>Services</dt>
                <dd>
                  <ul>
                    {day.services.map(({ serviceId, name, hours }) => (
                      <li key={serviceId ?? name}>
                        {name}
                        {hours != null && ` · ${hours} h`}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
          </dl>
        )}
        {renderActions?.(day)}
      </article>
    );
  });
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
  timeZone: "Time zone",
  guestCount: "Guest count",
  venue: "Venue",
  commitments: "Commitments",
  packageName: "Package",
  services: "Services",
  budget: "Budget",
} satisfies Partial<Record<keyof BookingRequest["resolvedDetails"], string>>;

export function ScopeFields({
  scope,
  servicesLabel = "Services",
  requestedDates,
}: {
  servicesLabel?: string;
  requestedDates?: string;
  scope: BookingRequest["resolvedDetails"];
}) {
  return (
    <>
      {requestedDates && (
        <div>
          <dt>Requested dates</dt>
          <dd>{requestedDates}</dd>
        </div>
      )}
      {(Object.keys(agreementLabels) as (keyof typeof agreementLabels)[]).map(
        (key) => {
          const value = scope[key];

          if (value === undefined) return null;

          return (
            <div key={key}>
              <dt>
                {key === "services" ? servicesLabel : agreementLabels[key]}
              </dt>
              <dd>{value ?? "Not provided"}</dd>
            </div>
          );
        },
      )}
    </>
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
