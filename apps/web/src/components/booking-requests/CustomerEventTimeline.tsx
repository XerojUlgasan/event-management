import { useEffect, useState } from "react";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  Badge,
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  notificationErrorMessage,
  useNotifications,
} from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import {
  listMyChangeRequests,
  requestDayChange,
  changeRequestedDay,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { CustomerEventHeader } from "./CustomerEventHeader";
import { groupCustomerEvents } from "../../lib/services/booking-requests/customer-event-timeline";
import {
  eventDayTones,
  bookingDate,
  bookingEventDayTime,
  bookingEventDayStatusLabels,
  closedDayChangeLabel,
} from "./BookingRequestDisplay";

type Day = BookingRequest["eventDays"][number];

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
  onSaved,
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
  onSaved: (item: BookingRequest) => void;
}) {
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<{
    item: BookingRequest;
    day: Day;
  } | null>(null);
  const [pendingView, setPendingView] = useState<DayChangeRequest | null>(null);
  const [kind, setKind] = useState<"cancel" | "reschedule">("reschedule");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { notify } = useNotifications();

  // Cancelling a booking closes its pending requests, so read them again.
  const cancelledBookings = items
    .filter(({ status }) => status === "cancelled")
    .map(({ id }) => id)
    .join();

  useEffect(() => {
    let active = true;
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
  }, [revision, cancelledBookings]);

  const events = groupCustomerEvents(items, now).flatMap(({ events }) =>
    events.map(({ item, group }) => ({
      item,
      group,
      days: item.eventDays
        .filter(({ status }) => status !== "moved" && status !== "cancelled")
        .sort((a, b) => a.date.localeCompare(b.date)),
    })),
  );

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editing || busy) return;

    setBusy(true);
    setError("");

    try {
      const input = {
        kind,
        proposedDate: kind === "reschedule" ? date : null,
      };

      if (editing.day.status === "requested") {
        const updated = await changeRequestedDay(
          editing.item,
          editing.day.id,
          input,
        );
        onSaved(updated);
        notify(
          kind === "cancel" ? "Event day cancelled." : "Event day rescheduled.",
        );
      } else {
        const request = await requestDayChange(
          editing.item.id,
          editing.day.id,
          input,
        );
        setRequests((rows) => [...rows, request]);
        notify("Change request sent.");
      }

      setEditing(null);
    } catch (cause) {
      setError(
        notificationErrorMessage(cause, "Unable to change this event day."),
      );
    } finally {
      setBusy(false);
    }
  }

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

                    const pending = requests.find(
                      (entry) =>
                        entry.eventDayId === day.id &&
                        entry.status === "pending",
                    );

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
                                  setKind("reschedule");
                                  setDate("");
                                  setError("");
                                  setEditing({ item, day });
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
                        {entry.kind === "cancel"
                          ? "Cancellation"
                          : "Reschedule"}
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
                              : closedDayChangeLabel}
                        </Badge>
                        {entry.declineReason && (
                          <p>Reason: {entry.declineReason}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {editing && (
        <Dialog
          title={
            editing.day.status === "requested"
              ? "Edit event day"
              : "Request a change"
          }
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <form className="day-change-form" onSubmit={submit}>
            <p>
              {editing.day.status === "requested"
                ? `Changes to ${bookingDate(editing.day.date)} take effect as soon as you save.`
                : `${bookingDate(editing.day.date)} stays booked until your organizer approves the request.`}
            </p>
            <fieldset disabled={busy}>
              <legend>What would you like to change?</legend>
              <label>
                <Input
                  variant="plain"
                  type="radio"
                  name="change-kind"
                  checked={kind === "reschedule"}
                  onChange={() => setKind("reschedule")}
                />{" "}
                Reschedule date
              </label>
              <label>
                <Input
                  variant="plain"
                  type="radio"
                  name="change-kind"
                  checked={kind === "cancel"}
                  onChange={() => setKind("cancel")}
                />{" "}
                Cancel this day
              </label>
              {kind === "reschedule" && (
                <FormField label="Proposed date">
                  {(props) => (
                    <Input
                      {...props}
                      type="date"
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  )}
                </FormField>
              )}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <div className="form-actions">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                Back
              </Button>
              <Button type="submit" pending={busy}>
                {editing.day.status === "requested"
                  ? kind === "cancel"
                    ? "Cancel event day"
                    : "Save new date"
                  : "Send request"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
      {pendingView && (
        <Dialog
          title="Pending change request"
          onClose={() => setPendingView(null)}
        >
          <p>
            {pendingView.kind === "cancel"
              ? "Cancel this day"
              : `Reschedule to ${pendingView.proposedDate ? bookingDate(pendingView.proposedDate) : ""}`}
          </p>
          <p>
            Your day remains booked while the organizer reviews this request.
          </p>
        </Dialog>
      )}
    </>
  );
}
