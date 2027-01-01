import { useEffect, useState } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  Badge,
  Button,
  Dialog,
  Icon,
  notificationErrorMessage,
} from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import {
  listMyChangeRequests,
  getMyChangeRequest,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";
import type { DayChangeDetail } from "@event-management/contracts/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { CustomerEventHeader } from "./CustomerEventHeader";
import { EventDayComparison } from "./EventDayComparison";
import { groupCustomerEvents } from "../../lib/services/booking-requests/customer-event-timeline";
import {
  eventDayTones,
  bookingDate,
  bookingEventDayTime,
  bookingEventDayStatusLabels,
  closedDayChangeLabel,
} from "./BookingRequestDisplay";

export const changeLabels = {
  cancel: "Cancellation",
  reschedule: "Reschedule",
  venue_change: "Venue change",
  service_change: "Service changes",
  edit_day: "Event day edit",
};

export function ChangeRequestDetails({
  request,
  onClose,
  onDetail,
}: {
  request: DayChangeRequest;
  onClose: () => void;
  onDetail?: (detail: DayChangeDetail) => void;
}) {
  const [detail, setDetail] = useState<DayChangeDetail | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setDetail(null);
    setError("");
    getMyChangeRequest(request.id).then(
      (value) => {
        if (active) {
          setDetail(value);
          onDetail?.(value);
        }
      },
      (cause) => {
        if (active)
          setError(
            notificationErrorMessage(cause, "Unable to load request details."),
          );
      },
    );

    return () => {
      active = false;
    };
  }, [request.id, attempt]);

  return (
    <Dialog title="Change request" onClose={onClose}>
      <p>
        {changeLabels[request.kind]} · {detail?.status ?? request.status}
      </p>
      {(detail?.declineReason ?? request.declineReason) && (
        <p>Reason: {detail?.declineReason ?? request.declineReason}</p>
      )}
      {detail?.status === "outdated" && (
        <p role="status">
          The current plan changed after this request. Open the latest plan to
          submit a new request.
        </p>
      )}
      {error ? (
        <p role="alert">
          {error}{" "}
          <Button
            variant="link"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </Button>
        </p>
      ) : !detail ? (
        <p role="status">Loading request details…</p>
      ) : (
        <>
          {detail.kind === "edit_day" && (
            <EventDayComparison
              before={detail.payload.before}
              after={detail.payload.after}
              timeZone={detail.timeZone}
              beforeLabel={
                detail.status === "outdated" ? "When requested" : "Current"
              }
            />
          )}
          {detail.kind === "reschedule" && (
            <p>Proposed: {bookingDate(detail.payload.proposedDate)}</p>
          )}
          {detail.kind === "venue_change" &&
            (["before", "after"] as const).map((side) => {
              const venue = detail.payload.display[side];

              return (
                <div key={side}>
                  <strong>
                    {side === "before"
                      ? "Venue when requested"
                      : "Proposed venue"}
                  </strong>
                  <p>
                    {venue.customerVenue?.name ??
                      venue.name ??
                      (venue.venueKind === "help_requested"
                        ? "Help requested"
                        : "No venue")}
                  </p>
                  {venue.customerVenue && (
                    <>
                      <p>{venue.customerVenue.address}</p>
                      {venue.customerVenue.instructions && (
                        <p>{venue.customerVenue.instructions}</p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          {detail.kind === "service_change" &&
            detail.payload.changes.map((change, index) => {
              const display = detail.payload.display.changes[index];

              return (
                <div key={index}>
                  <strong>
                    {change.op}: {display.name}
                  </strong>
                  {(["before", "after"] as const).map((side) => {
                    const values = display[side];

                    return values ? (
                      <p key={side}>
                        {side === "before" ? "Before" : "After"}
                        {values.requestedHours != null &&
                          ` · ${values.requestedHours} h`}
                        {values.requestedPax != null &&
                          ` · ${values.requestedPax} pax`}
                        {values.addonQuantities?.map(
                          (addon) => ` · ${addon.name} × ${addon.quantity}`,
                        )}
                        {values.addonQuantities?.length === 0 &&
                          " · No add-ons"}
                      </p>
                    ) : (
                      <p key={side}>
                        {side === "before" ? "Before" : "After"} · None
                      </p>
                    );
                  })}
                </div>
              );
            })}
        </>
      )}
    </Dialog>
  );
}

function closeDayMenu(button: HTMLButtonElement) {
  const menu = button.closest("details");

  if (menu) {
    menu.open = false;
    menu.querySelector("summary")?.focus();
  }
}

function handleDayMenuKey(event: React.KeyboardEvent<HTMLDetailsElement>) {
  const menu = event.currentTarget;

  if (!menu.open) return;

  if (event.key === "Escape") {
    event.stopPropagation();
    menu.open = false;
    menu.querySelector("summary")?.focus();

    return;
  }

  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

  event.preventDefault();
  const buttons = Array.from(menu.querySelectorAll("button"));

  const index = buttons.findIndex((button) => button === event.target);

  const next =
    event.key === "ArrowDown"
      ? (index + 1) % buttons.length
      : index <= 0
        ? buttons.length - 1
        : index - 1;
  buttons[next]?.focus();
}

export function CustomerEventTimeline({
  items,
  now,
  onDetails,
  onOpenChat,
  refreshKey = 0,
}: {
  items: BookingRequest[];
  now: Date;
  onDetails: (
    item: BookingRequest,
    opener: HTMLButtonElement,
    section: "overview" | "quotation",
    dayId?: string,
  ) => void;
  onOpenChat?: (bookingId: string) => void;
  refreshKey?: number;
}) {
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pendingView, setPendingView] = useState<DayChangeRequest | null>(null);

  // Cancelling a booking closes its pending requests, so read them again.
  const cancelledBookings = items
    .filter(({ status }) => status === "cancelled")
    .map(({ id }) => id)
    .join();

  useEffect(() => {
    let active = true;
    setLoaded(false);
    listMyChangeRequests().then(
      (rows) => {
        if (active) {
          setRequests(rows);
          setLoaded(true);
          setLoadError(false);
        }
      },
      () => {
        if (active) setLoadError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [revision, cancelledBookings, refreshKey]);

  const events = groupCustomerEvents(items, now).flatMap(({ events }) =>
    events.map(({ item, group }) => ({
      item,
      group,
      days: item.eventDays
        .filter(({ status }) => status !== "moved" && status !== "cancelled")
        .sort((a, b) => a.date.localeCompare(b.date)),
    })),
  );

  return (
    <>
      {loadError && (
        <p role="alert">
          Unable to load change requests.{" "}
          <Button
            variant="link"
            onClick={() => setRevision((value) => value + 1)}
          >
            Try again
          </Button>
        </p>
      )}
      <ul className="customer-booking-timeline">
        {events.map(({ item, days, group }, index) => {
          const year = days[0]?.date.slice(0, 4);
          const previousYear = events[index - 1]?.days.at(-1)?.date.slice(0, 4);
          const today =
            group === "today"
              ? calendarDateInTimeZone(now, item.timeZone)
              : null;

          const history = requests.filter(
            (entry) =>
              entry.bookingId === item.id && entry.status !== "pending",
          );

          const terminal = inquiryTerminalState(item);

          const canViewQuotation =
            item.salesMilestone === "quote_sent" ||
            item.eventDays.some(({ status }) =>
              ["scheduled", "moved", "cancelled"].includes(status),
            );

          return (
            <li
              key={item.id}
              className="customer-itinerary"
              data-today={group === "today"}
            >
              <CustomerEventHeader
                item={item}
                days={days}
                year={year !== previousYear ? year : undefined}
                onOpenChat={onOpenChat}
              />
              {days.length === 0 ? (
                <div className="customer-booking-empty">
                  <span>No active event days</span>
                  <Button
                    variant="link"
                    onClick={(e) =>
                      onDetails(item, e.currentTarget, "overview")
                    }
                  >
                    Booking details
                  </Button>
                </div>
              ) : (
                <ul className="customer-booking-days">
                  {days.map((day, dayIndex) => {
                    const date = new Date(day.date + "T00:00:00Z");
                    const isToday =
                      day.date === today &&
                      (day.status === "requested" ||
                        day.status === "scheduled");
                    const newYear =
                      dayIndex > 0 &&
                      day.date.slice(0, 4) !==
                        days[dayIndex - 1]?.date.slice(0, 4);
                    const dayLabel = bookingDate(day.date);

                    const pending = loaded
                      ? requests.find(
                          (entry) =>
                            entry.eventDayId === day.id &&
                            entry.status === "pending",
                        )
                      : undefined;

                    const canEdit =
                      day.status === "requested"
                        ? !terminal
                        : day.status === "scheduled" &&
                          loaded &&
                          !pending &&
                          (!terminal || terminal === "confirmed");

                    const tone = pending
                      ? "warning"
                      : eventDayTones[day.status];
                    const editLabel =
                      day.status === "requested"
                        ? "Edit event day"
                        : "Request a change";
                    const time = bookingEventDayTime(day, item.timeZone);
                    const timeLabel =
                      day.startsAt && day.endsAt
                        ? time.replace(" to ", " – ")
                        : time;
                    const compactTime = timeLabel.replace(
                      /:00 (?=AM|PM)/g,
                      " ",
                    );

                    return (
                      <li
                        key={day.id}
                        className="customer-day"
                        data-tone={tone}
                        data-today={isToday}
                      >
                        <span className="customer-day-dot" aria-hidden="true" />
                        <Button
                          variant="plain"
                          className="customer-day-link"
                          aria-label={`View details for ${item.eventType || "Event day"}, ${dayLabel}${isToday ? ", Today" : ""}, ${time}`}
                          onClick={(e) =>
                            onDetails(item, e.currentTarget, "overview", day.id)
                          }
                        >
                          <span
                            className="customer-date-stamp"
                            aria-hidden="true"
                          >
                            {newYear && <small>{date.getUTCFullYear()}</small>}
                            <small>
                              {formatEnPh(date, {
                                month: "short",
                                timeZone: "UTC",
                              })}
                            </small>
                            {date.getUTCDate()}
                          </span>
                          <span className="customer-day-name">
                            <time dateTime={day.date}>
                              <span className="customer-weekday">
                                {formatEnPh(date, {
                                  weekday: "long",
                                  timeZone: "UTC",
                                })}
                              </span>
                              <span className="customer-short-date">
                                {dayLabel}
                              </span>
                            </time>
                            {isToday && (
                              <span className="customer-day-today">Today</span>
                            )}
                          </span>
                          <span className="customer-day-time">
                            <Icon name="clock" size={16} />
                            <span className="customer-time-full">
                              {timeLabel}
                            </span>
                            <span className="customer-time-compact">
                              {compactTime}
                            </span>
                          </span>
                        </Button>
                        <Badge tone={tone}>
                          {pending ? (
                            <Icon name="clock" size={14} />
                          ) : day.status === "scheduled" ? (
                            <Icon name="check" size={15} />
                          ) : null}
                          {pending
                            ? "Change pending"
                            : day.status === "scheduled"
                              ? "Confirmed"
                              : bookingEventDayStatusLabels[day.status]}
                        </Badge>
                        <details
                          className="customer-day-menu"
                          onToggle={({ currentTarget: menu }) => {
                            if (!menu.open) return;

                            const bounds = menu.getBoundingClientRect();
                            const spaceBelow =
                              window.innerHeight - bounds.bottom;
                            const height =
                              menu.querySelector("div")?.offsetHeight ?? 0;
                            menu.dataset.above = String(
                              spaceBelow < height && bounds.top > spaceBelow,
                            );
                          }}
                          onBlur={(event) => {
                            if (
                              !event.currentTarget.contains(event.relatedTarget)
                            )
                              event.currentTarget.open = false;
                          }}
                          onKeyDown={handleDayMenuKey}
                        >
                          <summary
                            aria-label={`More actions for ${dayLabel}`}
                            title="More actions"
                          >
                            <Icon name="more" size={19} />
                          </summary>
                          <div>
                            <Button
                              icon="calendar"
                              variant="plain"
                              onClick={(e) => {
                                closeDayMenu(e.currentTarget);
                                onDetails(
                                  item,
                                  e.currentTarget,
                                  "overview",
                                  day.id,
                                );
                              }}
                            >
                              Booking details
                            </Button>
                            {canEdit && (
                              <Button
                                variant="plain"
                                icon="edit"
                                aria-label={`${editLabel} for ${dayLabel}`}
                                onClick={(e) => {
                                  closeDayMenu(e.currentTarget);
                                  onDetails(
                                    item,
                                    e.currentTarget,
                                    "overview",
                                    day.id,
                                  );
                                }}
                              >
                                {editLabel}
                              </Button>
                            )}
                            {canViewQuotation && (
                              <Button
                                icon="note"
                                variant="plain"
                                onClick={(e) => {
                                  closeDayMenu(e.currentTarget);
                                  onDetails(
                                    item,
                                    e.currentTarget,
                                    "quotation",
                                    day.id,
                                  );
                                }}
                              >
                                View quotation
                              </Button>
                            )}
                            {pending && (
                              <Button
                                icon="clock"
                                variant="plain"
                                onClick={(e) => {
                                  closeDayMenu(e.currentTarget);
                                  setPendingView(pending);
                                }}
                              >
                                View pending request
                              </Button>
                            )}
                            {item.status === "needs_details" && onOpenChat && (
                              <Button
                                icon="message"
                                variant="plain"
                                onClick={(e) => {
                                  closeDayMenu(e.currentTarget);
                                  onOpenChat(item.id);
                                }}
                              >
                                Open chat
                              </Button>
                            )}
                          </div>
                        </details>
                        {day.status === "declined" && day.declineReason && (
                          <p className="customer-day-reason">
                            {day.declineReason}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {history.length > 0 && (
                <details className="customer-change-history">
                  <summary>Change request history</summary>
                  <ul>
                    {history.map((entry) => (
                      <li key={entry.id}>
                        <time dateTime={entry.date}>
                          {bookingDate(entry.date)}
                        </time>
                        {" · "}
                        {changeLabels[entry.kind]}
                        {entry.proposedDate &&
                          ` · Proposed: ${bookingDate(entry.proposedDate)}`}{" "}
                        <Badge
                          tone={
                            entry.status === "approved"
                              ? "success"
                              : entry.status === "declined"
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {entry.status === "approved"
                            ? "Approved"
                            : entry.status === "declined"
                              ? "Declined"
                              : entry.status === "outdated"
                                ? "Outdated"
                                : closedDayChangeLabel}
                        </Badge>
                        {entry.declineReason && (
                          <p>Reason: {entry.declineReason}</p>
                        )}
                        <Button
                          variant="link"
                          onClick={() => setPendingView(entry)}
                        >
                          View request
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {pendingView && (
        <ChangeRequestDetails
          request={pendingView}
          onDetail={(detail) =>
            setRequests((rows) =>
              rows.map((row) => (row.id === detail.id ? detail : row)),
            )
          }
          onClose={() => setPendingView(null)}
        />
      )}
    </>
  );
}
