import { useEffect, useRef, useState } from "react";
import {
  getEditDayChanges,
  inquiryTerminalState,
  type BookingEventDay,
  type EditDaySnapshot,
} from "@event-management/contracts/booking-requests";
import type { EventDayPlan } from "@event-management/contracts/inquiry-workflow";
import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import {
  Button,
  Dialog,
  notificationErrorMessage,
  useNotifications,
} from "@event-management/ui";
import { CustomerPlanning, CustomerPlanningEditor } from "./CustomerPlanning";
import {
  getMyBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import {
  changeRequestedDay,
  listMyChangeRequests,
  requestDayChange,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";
import { getBookingPlanningCatalog } from "../../lib/data/booking-requests/planning-catalog";
import { ApiError } from "../../lib/http/request";
import { customerEditSnapshots } from "../../lib/utils/event-days/customer-edit-snapshot";
import { bookingDate } from "./BookingRequestDisplay";
import { ChangeRequestDetails, changeLabels } from "./CustomerEventTimeline";
import { EventDayComparison } from "./EventDayComparison";
import "../../styles/booking-requests/customer-day-planning.css";

type Editing = {
  booking: BookingRequest;
  day: BookingEventDay;
  catalog: OrganizerCatalog;
};

type Review = {
  plan: EventDayPlan;
  before: EditDaySnapshot;
  after: EditDaySnapshot;
};

export function CustomerDayPlanning({
  booking,
  initialDayId,
  onSaved,
  onRequestsChanged,
  onSelectedDayChange,
  onBusyChange,
  onEditingChange,
}: {
  booking: BookingRequest;
  initialDayId?: string;
  onSaved: (booking: BookingRequest) => void;
  onRequestsChanged?: () => void;
  onSelectedDayChange?: (id: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [selectedDayId, setSelectedDayId] = useState(
    initialDayId ?? booking.eventDays[0]?.id ?? "",
  );
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [retryDay, setRetryDay] = useState<BookingEventDay | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [draft, setDraft] = useState<EventDayPlan>();
  const [stale, setStale] = useState(false);
  const [cancelDay, setCancelDay] = useState<BookingEventDay | null>(null);
  const [view, setView] = useState<DayChangeRequest | null>(null);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const { notify } = useNotifications();

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setLookupError("");
    listMyChangeRequests().then(
      (rows) => {
        if (active) {
          setRequests(rows.filter((row) => row.bookingId === booking.id));
          setLoaded(true);
        }
      },
      (cause) => {
        if (active)
          setLookupError(
            notificationErrorMessage(cause, "Unable to load change requests."),
          );
      },
    );

    return () => {
      active = false;
    };
  }, [booking.id, attempt]);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    onEditingChange?.(!!editing && editing.booking.id === booking.id);
  }, [editing, booking.id, onEditingChange]);

  useEffect(() => {
    generation.current += 1;
    busyRef.current = false;
    setBusy(false);
    setSelectedDayId(initialDayId ?? booking.eventDays[0]?.id ?? "");
    setEditing(null);
    setReview(null);
    setDraft(undefined);
    setCancelDay(null);
    setView(null);

    return () => {
      generation.current += 1;
      busyRef.current = false;
    };
  }, [booking.id]);

  useEffect(() => {
    if (!editing) return;

    const current = booking.eventDays.find((day) => day.id === editing.day.id);

    if (
      !current ||
      current.updatedAt !== editing.day.updatedAt ||
      current.status !== editing.day.status
    )
      setStale(true);
  }, [booking, editing]);

  function closeEdit() {
    setEditing(null);
    setReview(null);
    setDraft(undefined);
    setStale(false);
    setError("");
  }
  function refreshRequests() {
    setAttempt((value) => value + 1);
    onRequestsChanged?.();
  }
  async function open(day: BookingEventDay) {
    if (busyRef.current) return;

    busyRef.current = true;
    const current = ++generation.current;
    setBusy(true);
    setError("");
    setRetryDay(null);

    try {
      const [{ bookingRequest }, latestRequests, catalog] = await Promise.all([
        getMyBookingRequest(booking.id),
        listMyChangeRequests().catch(() => null),
        getBookingPlanningCatalog(booking.id),
      ]);

      if (current !== generation.current) return;

      const latest = bookingRequest.eventDays.find(
        (item) => item.id === day.id,
      );

      const terminal = inquiryTerminalState(bookingRequest);

      if (
        !latest ||
        (latest.status === "requested"
          ? !!terminal
          : latest.status !== "scheduled" ||
            (!!terminal && terminal !== "confirmed"))
      )
        throw new Error("This event day is no longer available for editing.");

      if (!latestRequests && latest.status === "scheduled")
        throw new Error("Unable to check for a pending request. Try again.");

      if (latestRequests) {
        setRequests(
          latestRequests.filter((item) => item.bookingId === booking.id),
        );
        setLoaded(true);
      }

      if (
        latestRequests?.some(
          (item) =>
            item.bookingId === booking.id &&
            item.eventDayId === day.id &&
            item.status === "pending",
        )
      )
        throw new Error("This event day already has a pending request.");

      onSaved(bookingRequest);
      setSelectedDayId(latest.id);
      setEditing({ booking: bookingRequest, day: latest, catalog });
      setReview(null);
      setDraft(undefined);
      setStale(false);
    } catch (cause) {
      if (current === generation.current) {
        setError(
          notificationErrorMessage(
            cause,
            "Unable to load the latest event day.",
          ),
        );
        setRetryDay(day);
      }
    } finally {
      if (current === generation.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  function reviewPlan(plan: EventDayPlan) {
    if (!editing) return;

    try {
      const snapshots = customerEditSnapshots(
        editing.day,
        plan,
        editing.catalog,
      );

      if (!getEditDayChanges(snapshots.before, snapshots.after).length) {
        setError("Make a change before continuing.");

        return;
      }

      setDraft(plan);
      setReview({ plan, ...snapshots });
      setError("");
    } catch (cause) {
      setError(notificationErrorMessage(cause, "Unable to review this plan."));
    }
  }

  async function submit() {
    if (!editing || !review || busyRef.current || stale) return;

    busyRef.current = true;
    const current = generation.current;
    setBusy(true);
    setError("");

    try {
      const input = {
        kind: "edit_day" as const,
        expectedUpdatedAt: editing.day.updatedAt,
        payload: { day: review.plan },
      };

      if (editing.day.status === "requested") {
        const updated = await changeRequestedDay(
          editing.booking,
          editing.day.id,
          input,
        );

        if (current !== generation.current) return;

        onSaved(updated);
        notify("Event day saved.");
      } else {
        await requestDayChange(editing.booking.id, editing.day.id, input);

        if (current !== generation.current) return;

        notify("Change request sent.");
      }

      closeEdit();
      refreshRequests();
    } catch (cause) {
      if (current !== generation.current) return;

      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const { bookingRequest } = await getMyBookingRequest(
            editing.booking.id,
          );

          if (current !== generation.current) return;

          const latest = bookingRequest.eventDays.find(
            (day) => day.id === editing.day.id,
          );

          if (
            !latest ||
            latest.updatedAt !== editing.day.updatedAt ||
            latest.status !== editing.day.status
          ) {
            onSaved(bookingRequest);
            setStale(true);
          }
        } catch {
          if (current !== generation.current) return;

          setError(
            "Unable to check whether the day changed. Retry before submitting.",
          );

          return;
        }
      }

      setError(
        notificationErrorMessage(cause, "Unable to save this event day."),
      );
    } finally {
      if (current === generation.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  async function cancel() {
    if (!cancelDay || busyRef.current) return;

    busyRef.current = true;
    const current = generation.current;
    setBusy(true);
    setError("");

    try {
      const [{ bookingRequest }, latestRequests] = await Promise.all([
        getMyBookingRequest(booking.id),
        listMyChangeRequests().catch(() => null),
      ]);

      if (current !== generation.current) return;

      const day = bookingRequest.eventDays.find(
        (item) => item.id === cancelDay.id,
      );

      if (
        !day ||
        day.updatedAt !== cancelDay.updatedAt ||
        day.status !== cancelDay.status ||
        (!latestRequests && day.status === "scheduled") ||
        latestRequests?.some(
          (item) =>
            item.bookingId === booking.id &&
            item.eventDayId === cancelDay.id &&
            item.status === "pending",
        )
      ) {
        onSaved(bookingRequest);
        refreshRequests();
        setCancelDay(null);
        throw new Error(
          "This day changed. Review the latest plan before cancelling.",
        );
      }

      const input = { kind: "cancel" as const, proposedDate: null };

      if (day.status === "requested") {
        const updated = await changeRequestedDay(bookingRequest, day.id, input);

        if (current !== generation.current) return;

        onSaved(updated);
        notify("Event day cancelled.");
      } else if (day.status === "scheduled") {
        await requestDayChange(bookingRequest.id, day.id, {
          ...input,
          expectedUpdatedAt: day.updatedAt,
        });

        if (current !== generation.current) return;

        notify("Cancellation request sent.");
      } else throw new Error("This event day can no longer be cancelled.");

      setCancelDay(null);
      refreshRequests();
    } catch (cause) {
      if (current !== generation.current) return;

      setError(
        notificationErrorMessage(cause, "Unable to cancel this event day."),
      );
    } finally {
      if (current === generation.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  const terminal = inquiryTerminalState(booking);

  return (
    <div className="customer-day-planning">
      {lookupError && (
        <p role="alert">
          {lookupError}{" "}
          <Button variant="link" onClick={refreshRequests}>
            Try again
          </Button>
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          {retryDay && (
            <Button
              variant="link"
              disabled={busy}
              onClick={() => void open(retryDay)}
            >
              Retry editing
            </Button>
          )}
        </p>
      )}
      {editing && editing.booking.id === booking.id ? (
        <>
          <p>Finish or cancel editing before leaving this plan.</p>
          {stale ? (
            <div role="alert">
              <p>This day changed. Load the latest plan before continuing.</p>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void open(editing.day)}
              >
                Load latest plan
              </Button>
              <Button variant="link" disabled={busy} onClick={closeEdit}>
                Back
              </Button>
            </div>
          ) : review ? (
            <section className="customer-day-review">
              <header>
                <h3>Review event day</h3>
                <p>{bookingDate(editing.day.date)}</p>
              </header>
              <EventDayComparison
                before={review.before}
                after={review.after}
                timeZone={booking.timeZone}
              />
              <p>
                {editing.day.status === "scheduled"
                  ? "The day stays booked until your organizer approves this request."
                  : "These changes take effect when saved."}
              </p>
              <div className="customer-day-review-actions">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setReview(null)}
                >
                  Back to edit
                </Button>
                <Button disabled={busy} onClick={() => void submit()}>
                  {busy
                    ? "Saving…"
                    : editing.day.status === "scheduled"
                      ? "Send request"
                      : "Save changes"}
                </Button>
              </div>
            </section>
          ) : (
            <CustomerPlanningEditor
              booking={editing.booking}
              day={editing.day}
              catalog={editing.catalog}
              initialPlan={draft}
              onReview={reviewPlan}
              onCancel={closeEdit}
            />
          )}
        </>
      ) : (
        <CustomerPlanning
          booking={booking}
          selectedDayId={selectedDayId}
          onSelectDay={(id) => {
            generation.current += 1;
            busyRef.current = false;
            setBusy(false);
            closeEdit();
            setSelectedDayId(id);
            onSelectedDayChange?.(id);
          }}
          actions={(day) => {
            const pending = loaded
              ? requests.find(
                  (entry) =>
                    entry.bookingId === booking.id &&
                    entry.eventDayId === day.id &&
                    entry.status === "pending",
                )
              : undefined;

            const eligible =
              day.status === "requested"
                ? !terminal
                : day.status === "scheduled" &&
                  (!terminal || terminal === "confirmed");

            return (
              <div className="customer-day-actions">
                {!loaded && !lookupError && (
                  <p role="status">Checking change requests…</p>
                )}
                {pending ? (
                  <Button variant="secondary" onClick={() => setView(pending)}>
                    View pending request
                  </Button>
                ) : eligible && (loaded || day.status === "requested") ? (
                  <>
                    <Button
                      variant="secondary"
                      size="icon"
                      icon="edit"
                      aria-label="Edit"
                      title="Edit"
                      disabled={busy}
                      onClick={() => void open(day)}
                    />
                    <Button
                      variant="secondary"
                      size="icon"
                      icon="close"
                      aria-label="Cancel day"
                      title="Cancel day"
                      disabled={busy}
                      onClick={() => setCancelDay(day)}
                    />
                  </>
                ) : null}
              </div>
            );
          }}
        />
      )}
      {requests.some(
        (entry) => entry.bookingId === booking.id && entry.status !== "pending",
      ) && (
        <details>
          <summary>Change request history</summary>
          <ul>
            {requests
              .filter(
                (entry) =>
                  entry.bookingId === booking.id && entry.status !== "pending",
              )
              .map((entry) => (
                <li key={entry.id}>
                  {bookingDate(entry.date)} · {changeLabels[entry.kind]} ·{" "}
                  {entry.status}{" "}
                  <Button variant="link" onClick={() => setView(entry)}>
                    View request
                  </Button>
                </li>
              ))}
          </ul>
        </details>
      )}
      {cancelDay &&
        booking.eventDays.some((day) => day.id === cancelDay.id) && (
          <Dialog
            title="Cancel event day?"
            onClose={() => {
              if (!busy) setCancelDay(null);
            }}
          >
            <p>
              {cancelDay.status === "scheduled"
                ? `Your organizer must approve cancellation of ${bookingDate(cancelDay.date)}. It remains booked until then.`
                : `${bookingDate(cancelDay.date)} will be cancelled.`}
            </p>
            {error && <p role="alert">{error}</p>}
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setCancelDay(null)}
            >
              Go back
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void cancel()}
            >
              {busy
                ? "Saving…"
                : cancelDay.status === "scheduled"
                  ? "Send cancellation request"
                  : "Cancel day"}
            </Button>
          </Dialog>
        )}
      {view && view.bookingId === booking.id && (
        <ChangeRequestDetails
          request={view}
          onDetail={(detail) =>
            setRequests((rows) =>
              rows.map((row) => (row.id === detail.id ? detail : row)),
            )
          }
          onClose={() => setView(null)}
        />
      )}
    </div>
  );
}
