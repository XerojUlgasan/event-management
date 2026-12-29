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
import { groupCustomerEvents } from "../../lib/services/booking-requests/customer-event-timeline";
import {
  BookingStatusBadge,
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

  const events = groupCustomerEvents(items, now).flatMap(
    ({ events }) => events,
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
      <ul className="event-timeline-list customer-booking-timeline">
        {events.map(({ item }) => {
          const days = item.eventDays
            .filter(
              ({ status }) => status !== "moved" && status !== "cancelled",
            )
            .sort((a, b) => a.date.localeCompare(b.date));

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
            <li key={item.id} className="customer-itinerary">
              <header className="customer-booking-flag">
                <h3>{item.eventType?.trim() || "Event inquiry"}</h3>
                {item.organizerName && <span>{item.organizerName}</span>}
              </header>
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
                  {days.map((day) => {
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

                    return (
                      <li key={day.id} className="customer-day">
                        <div className="customer-day-copy">
                          <Button
                            variant="plain"
                            className="customer-day-link"
                            aria-label={`View details for ${item.eventType || "Event day"}, ${dayLabel}`}
                            onClick={(e) =>
                              onDetails(
                                item,
                                e.currentTarget,
                                "overview",
                                day.id,
                              )
                            }
                          >
                            <time dateTime={day.date}>{dayLabel}</time>
                          </Button>
                          {day.status === "declined" && day.declineReason && (
                            <p>{day.declineReason}</p>
                          )}
                          {day.startsAt && (
                            <span>
                              {bookingEventDayTime(day, item.timeZone)}
                            </span>
                          )}
                        </div>
                        <Badge
                          tone={
                            pending
                              ? "warning"
                              : day.status === "scheduled"
                                ? "success"
                                : day.status === "declined"
                                  ? "danger"
                                  : "neutral"
                          }
                        >
                          {pending
                            ? "Change pending"
                            : day.status === "scheduled"
                              ? "Confirmed"
                              : bookingEventDayStatusLabels[day.status]}
                        </Badge>
                        <div className="customer-day-actions">
                          {canEdit && (
                            <Button
                              variant="plain"
                              icon="edit"
                              aria-label={
                                day.status === "requested"
                                  ? `Edit event day for ${dayLabel}`
                                  : `Request a change for ${dayLabel}`
                              }
                              title={
                                day.status === "requested"
                                  ? "Edit event day"
                                  : "Request a change"
                              }
                              onClick={() => {
                                setKind("reschedule");
                                setDate("");
                                setError("");
                                setEditing({ item, day });
                              }}
                            />
                          )}
                          <details
                            className="customer-day-menu"
                            onBlur={(event) => {
                              if (
                                !event.currentTarget.contains(
                                  event.relatedTarget,
                                )
                              )
                                event.currentTarget.open = false;
                            }}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Escape" &&
                                event.currentTarget.open
                              ) {
                                event.stopPropagation();
                                event.currentTarget.open = false;
                                event.currentTarget
                                  .querySelector("summary")
                                  ?.focus();
                              }
                            }}
                          >
                            <summary
                              aria-label={`More actions for ${dayLabel}`}
                              title="More actions"
                            >
                              <Icon name="more" size={19} />
                            </summary>
                            <div>
                              <Button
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
                              {canViewQuotation && (
                                <Button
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
                                  variant="plain"
                                  onClick={(e) => {
                                    closeDayMenu(e.currentTarget);
                                    setPendingView(pending);
                                  }}
                                >
                                  View pending request
                                </Button>
                              )}
                              {item.status === "needs_details" &&
                                onOpenChat && (
                                  <Button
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
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {(!days.length ||
                days.some(({ status }) => status === "requested")) && (
                <div className="customer-booking-status">
                  <BookingStatusBadge
                    status={item.status}
                    milestone={item.salesMilestone}
                    eventDays={item.eventDays}
                  />
                </div>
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
