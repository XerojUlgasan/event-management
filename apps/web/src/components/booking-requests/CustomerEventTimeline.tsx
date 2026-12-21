import { Fragment, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  useNotifications,
} from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import {
  listMyChangeRequests,
  requestDayChange,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";
import { groupCustomerEvents } from "../../lib/services/booking-requests/customer-event-timeline";
import {
  BookingStatusBadge,
  bookingDate,
  bookingEventDayTime,
  bookingEventDayStatusLabels,
} from "./BookingRequestDisplay";

type Day = BookingRequest["eventDays"][number];

export function CustomerEventTimeline({
  items,
  now,
  onDetails,
  onOpenChat,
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
  const { notify, notifyError } = useNotifications();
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
  }, [revision]);

  const events = groupCustomerEvents(items, now).flatMap(
    ({ events }) => events,
  );

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editing || busy) return;

    setBusy(true);
    setError("");

    try {
      const request = await requestDayChange(editing.item.id, editing.day.id, {
        kind,
        proposedDate: kind === "reschedule" ? date : null,
      });
      setRequests((rows) => [...rows, request]);
      setEditing(null);
      notify("Change request sent.");
    } catch (cause) {
      setError(notifyError(cause, "Unable to send change request."));
    } finally {
      setBusy(false);
    }
  }

  const historical = (day: Day) =>
    day.status === "moved" || day.status === "cancelled";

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
      <ul className="event-timeline-list">
        {events.map(({ item }) => (
          <li key={item.id} className="customer-itinerary">
            <header className="customer-itinerary-hero">
              <p>
                {item.organizerName || "Organizer unavailable"} ·{" "}
                {item.timeZone}
              </p>
              <h3>{item.eventType?.trim() || "Event inquiry"}</h3>
            </header>
            <div className="customer-itinerary-body">
              {(!item.eventDays.length ||
                item.eventDays.some((day) => day.status === "requested")) && (
                <BookingStatusBadge
                  status={item.status}
                  milestone={item.salesMilestone}
                  eventDays={item.eventDays}
                />
              )}
              <h4>Event days</h4>
              {item.eventDays.length === 0 && (
                <Button
                  variant="secondary"
                  onClick={(e) => onDetails(item, e.currentTarget, "overview")}
                >
                  Booking details
                </Button>
              )}
              {[...item.eventDays]
                .sort(
                  (a, b) =>
                    Number(historical(a)) - Number(historical(b)) ||
                    a.date.localeCompare(b.date),
                )
                .map((day, index, days) => {
                  const pending = requests.find(
                    (request) =>
                      request.eventDayId === day.id &&
                      request.status === "pending",
                  );

                  const replacement = item.eventDays.find(
                    (entry) => entry.id === day.replacementEventDayId,
                  );

                  const label =
                    day.status === "scheduled"
                      ? "Confirmed"
                      : bookingEventDayStatusLabels[day.status];

                  return (
                    <Fragment key={day.id}>
                      {historical(day) &&
                        (index === 0 || !historical(days[index - 1]!)) && (
                          <h4>History</h4>
                        )}
                      <div className="customer-day">
                        <div className="customer-day-date">
                          <span>
                            {new Intl.DateTimeFormat("en-PH", {
                              month: "short",
                              timeZone: "UTC",
                            }).format(new Date(`${day.date}T00:00:00Z`))}
                          </span>
                          <strong>{Number(day.date.slice(8, 10))}</strong>
                        </div>
                        <div className="customer-day-copy">
                          <Button
                            variant="plain"
                            className="customer-day-link"
                            aria-label={`View details for ${item.eventType || "Event day"}, ${bookingDate(day.date)}`}
                            onClick={(e) =>
                              onDetails(
                                item,
                                e.currentTarget,
                                "overview",
                                day.id,
                              )
                            }
                          >
                            <strong>
                              {day.packageName ||
                                new Intl.DateTimeFormat("en-PH", {
                                  weekday: "long",
                                  timeZone: "UTC",
                                }).format(new Date(day.date + "T00:00:00Z"))}
                            </strong>
                            <span>
                              {bookingDate(day.date)}
                              {day.startsAt && (
                                <span className="customer-day-time">
                                  {bookingEventDayTime(day, item.timeZone)
                                    .replaceAll(" AM", "\u00a0AM")
                                    .replaceAll(" PM", "\u00a0PM")}
                                </span>
                              )}
                            </span>
                          </Button>
                          {replacement && (
                            <Button
                              variant="link"
                              onClick={(e) =>
                                onDetails(
                                  item,
                                  e.currentTarget,
                                  "overview",
                                  replacement.id,
                                )
                              }
                            >
                              View replacement · {bookingDate(replacement.date)}
                            </Button>
                          )}
                        </div>
                        <Badge
                          tone={
                            pending
                              ? "warning"
                              : day.status === "scheduled"
                                ? "success"
                                : "neutral"
                          }
                        >
                          {pending ? "Change pending" : label}
                        </Badge>
                        <div className="customer-day-actions">
                          {day.status === "scheduled" && loaded && !pending && (
                            <Button
                              variant="plain"
                              icon="edit"
                              aria-label={`Request a change for ${bookingDate(day.date)}`}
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
                              if (event.key === "Escape") {
                                event.currentTarget.open = false;
                                event.currentTarget
                                  .querySelector("summary")
                                  ?.focus();
                              }
                            }}
                          >
                            <summary
                              aria-label={`More actions for ${bookingDate(day.date)}`}
                            >
                              <Icon name="more" size={19} />
                            </summary>
                            <div>
                              <Button
                                variant="plain"
                                onClick={(e) =>
                                  onDetails(
                                    item,
                                    e.currentTarget,
                                    "overview",
                                    day.id,
                                  )
                                }
                              >
                                Booking details
                              </Button>
                              {(item.salesMilestone === "quote_sent" ||
                                item.eventDays.some((entry) =>
                                  ["scheduled", "moved", "cancelled"].includes(
                                    entry.status,
                                  ),
                                )) && (
                                <Button
                                  variant="plain"
                                  onClick={(e) =>
                                    onDetails(
                                      item,
                                      e.currentTarget,
                                      "quotation",
                                      day.id,
                                    )
                                  }
                                >
                                  View quotation
                                </Button>
                              )}
                              {pending && (
                                <Button
                                  variant="plain"
                                  onClick={() => setPendingView(pending)}
                                >
                                  View pending request
                                </Button>
                              )}
                              {item.status === "needs_details" &&
                                onOpenChat && (
                                  <Button
                                    variant="plain"
                                    onClick={() => onOpenChat(item.id)}
                                  >
                                    Open chat
                                  </Button>
                                )}
                            </div>
                          </details>
                        </div>
                      </div>
                    </Fragment>
                  );
                })}
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <Dialog
          title="Request a change"
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <form className="day-change-form" onSubmit={submit}>
            <p>
              {bookingDate(editing.day.date)} stays booked until your organizer
              approves the request.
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
                Send request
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
