import {
  inquiryTerminalState,
  type BookingEventDay,
  type EventDayStatus,
  type SalesMilestone,
} from "@event-management/contracts/booking-requests";
import { Badge, type BadgeTone } from "@event-management/ui";
import { VenueLocationSummary } from "../catalog/VenueLocationSummary";
import type { ReactNode } from "react";
import {
  formatClockTime,
  formatEnPh,
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../lib/utils/formatting/dates";
import { localInput } from "../../lib/utils/event-days/event-day-time";
import type {
  BookingRequest,
  BookingStatus,
} from "../../lib/data/booking-requests/requests";
import { VenueArrangementSummary } from "./VenueArrangementFields";

export const bookingStatusLabels: Record<BookingStatus, string> = {
  under_review: "Under review",
  needs_details: "Needs details",
  accepted: "Accepted for processing",
  declined: "Declined",
  cancelled: "Cancelled",
};

export const closedDayChangeLabel = "Closed because booking was cancelled";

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
  eventDays,
}: {
  status: BookingStatus;
  milestone?: SalesMilestone | null;
  eventDays?: readonly Pick<BookingEventDay, "status">[];
}) {
  const terminal = inquiryTerminalState({
    status,
    salesMilestone: milestone,
    eventDays,
  });

  if (terminal === "confirmed")
    return <Badge tone="success">Booking confirmed</Badge>;

  if (terminal === "closed") return <Badge tone="info">Inquiry closed</Badge>;

  if (terminal)
    return <Badge tone="danger">{bookingStatusLabels[terminal]}</Badge>;

  if (eventDays?.some(({ status }) => status === "scheduled"))
    return <Badge tone="info">Some days scheduled</Badge>;

  if (milestone === "quote_sent") return <Badge tone="info">Quote sent</Badge>;

  return (
    <Badge tone={status === "accepted" ? "success" : "warning"}>
      {bookingStatusLabels[status]}
    </Badge>
  );
}

export function requestedSummary(item: BookingRequest) {
  const days = [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date));

  if (!days.length) return "Date not provided";

  return `${bookingDate(days[0].date)}${days.length > 1 ? ` + ${days.length - 1} more` : ""}`;
}

export const bookingEventDayStatusLabels: Record<EventDayStatus, string> = {
  requested: "Requested",
  scheduled: "Scheduled",
  postponed: "Postponed",
  moved: "Moved",
  cancelled: "Cancelled",
  declined: "Declined",
};

export const eventDayTones: Record<EventDayStatus, BadgeTone> = {
  requested: "neutral",
  scheduled: "success",
  postponed: "warning",
  moved: "info",
  cancelled: "danger",
  declined: "danger",
};

export function bookingEventDayTime(
  day: Pick<BookingEventDay, "date" | "startsAt" | "endsAt">,
  timeZone: string,
) {
  if (!day.startsAt) return "Time to be arranged";

  const time = (value: string) => {
    const local = localInput(value, timeZone);

    return local.slice(0, 10) === day.date
      ? formatClockTime(local.slice(11))
      : bookingDateTime(value, timeZone);
  };

  return day.endsAt
    ? `${time(day.startsAt)} to ${time(day.endsAt)}`
    : `${time(day.startsAt)} · End time to be arranged`;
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
        {day.status === "declined" && day.declineReason && (
          <p className="requested-day-operational">{day.declineReason}</p>
        )}
        {replacement && (
          <p className="requested-day-operational">
            Replacement date · {bookingDate(replacement.date)}
          </p>
        )}
        {((day.venueKind !== "none" &&
          (day.venueName || day.packageVenueName)) ||
          day.venueKind === "customer_provided" ||
          day.venueKind === "help_requested" ||
          day.setup ||
          day.services.length > 0) && (
          <dl className="booking-day-arrangements">
            {((day.venueKind !== "none" &&
              (day.venueName || day.packageVenueName)) ||
              day.venueKind === "customer_provided" ||
              day.venueKind === "help_requested") && (
              <div>
                <dt>Venue</dt>
                <dd>
                  {day.venueKind === "customer_provided" ||
                  day.venueKind === "help_requested" ? (
                    <VenueArrangementSummary
                      kind={day.venueKind}
                      customerVenue={day.customerVenue}
                    />
                  ) : (
                    <>
                      {day.venueName ?? day.packageVenueName}
                      {day.venueKind === "included"
                        ? " · included in package"
                        : day.venueKind === "separate"
                          ? " · separate venue"
                          : ""}
                      <VenueLocationSummary location={day.venueLocation} />
                    </>
                  )}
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
                    {day.services.map(
                      ({ serviceId, name, requestedHours, requestedPax }) => (
                        <li key={serviceId ?? name}>
                          {name}
                          {requestedHours != null && ` · ${requestedHours} h`}
                          {requestedPax != null && ` · ${requestedPax} pax`}
                        </li>
                      ),
                    )}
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
  return <CapacityNotice booking={booking} />;
}

export function CapacityNotice({ booking }: { booking: BookingRequest }) {
  const overCapacity = booking.eventDays.flatMap((day) => {
    const capacity = day.venueId ? day.venueMaxGuests : null;

    return capacity != null &&
      day.guestCount != null &&
      day.guestCount > capacity
      ? [{ day, capacity }]
      : [];
  });

  if (!overCapacity.length) return null;

  return (
    <>
      {overCapacity.map(({ day, capacity }) => (
        <p key={day.id} className="booking-details-note">
          {bookingDate(day.date)}: guest count exceeds the venue’s capacity of{" "}
          {capacity}.
        </p>
      ))}
    </>
  );
}
