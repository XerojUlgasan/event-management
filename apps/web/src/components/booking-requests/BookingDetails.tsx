import "../../styles/booking-requests/event-drawer.css";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  Button,
  FormField,
  Icon,
  Input,
  NativeDialog,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  getMyBookingRequest,
  updateRequestedDayTimes,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import { ApiError } from "../../lib/http/request";
import { getLatestSentQuotation } from "../../lib/services/quotations/latest-sent-quotation";
import { durationLabel } from "../../lib/utils/booking-requests/duration";
import {
  localInput,
  zonedInstant,
} from "../../lib/utils/event-days/event-day-time";
import { formatClockTime, formatEnPh } from "../../lib/utils/formatting/dates";
import { formatBudget } from "../../lib/utils/formatting/money";
import { Quotations } from "../quotations/Quotations";
import { BookingIntake } from "./BookingIntake";
import { BookingOverview } from "./BookingOverview";
import { BookingPackage } from "./BookingPackage";
import {
  bookingDate,
  bookingDateTime,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";
import { BookingStatusHistory } from "./BookingStatusHistory";
import { InquirySelections } from "./InquirySelections";

const sections = [
  { value: "overview", label: "Overview" },
  { value: "package", label: "Package" },
  { value: "quotation", label: "Quotation" },
].map((section) => ({
  ...section,
  id: `booking-details-tab-${section.value}`,
  panelId: `booking-details-panel-${section.value}`,
}));

type BookingDay = NonNullable<BookingRequest["requestedDays"]>[number];

export function BookingDetails({
  item,
  onClose,
  onRestoreFocus,
  onOpenChat,
  onSaved,
  requestActions,
}: {
  item: BookingRequest;
  onClose: () => void;
  onRestoreFocus: () => void;
  onOpenChat?: (reference: string) => void;
  onSaved: (item: BookingRequest) => void;
  requestActions: ReactNode;
}) {
  const [pageTab, setPageTab] = useState("overview");
  const [quoteState, setQuoteState] = useState<
    "loading" | "available" | "missing" | "unavailable"
  >("loading");
  const terminal = inquiryTerminalState(item);
  const dialog = useRef<HTMLDialogElement>(null);
  const quotationPanel = useRef<HTMLDivElement>(null);
  const focusQuotation = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();

    return () => {
      element?.close();
      onRestoreFocus();
    };
  }, [onRestoreFocus]);

  useEffect(() => {
    let active = true;
    void getLatestSentQuotation(item.id, false).then(
      (quote) => {
        if (active) setQuoteState(quote ? "available" : "missing");
      },
      () => {
        if (active) setQuoteState("unavailable");
      },
    );

    return () => {
      active = false;
    };
  }, [item.id]);

  useEffect(() => {
    if (pageTab === "quotation" && focusQuotation.current) {
      quotationPanel.current?.focus();
      focusQuotation.current = false;
    }
  }, [pageTab]);

  const section = sections.find(({ value }) => value === pageTab)!;

  const days = item.requestedDays ?? [];

  const hasOrganizerSchedule = days.some(
    ({ eventDayId, operationalSchedule }) => eventDayId || operationalSchedule,
  );

  const hasRequestedDate =
    days.length > 0 ||
    Boolean(item.preferredDate && !item.inquiryDetails?.dateFlexible);

  const hasTimes =
    days.some(({ startsAt, endsAt, operationalSchedule }) =>
      Boolean(startsAt || endsAt || operationalSchedule),
    ) || Boolean(item.startsAt || item.endsAt);

  const budget = item.budget?.trim();
  const contactName = item.contactName?.trim();
  const phoneNumber = item.phoneNumber?.trim();

  return createPortal(
    <NativeDialog
      ref={dialog}
      className="modal-backdrop booking-details-dialog"
      aria-labelledby="booking-details-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="modal inquiry-drawer">
        <Button
          variant="plain"
          icon="close"
          className="modal-close"
          aria-label="Close request details"
          onClick={onClose}
        />
        <h2 id="booking-details-title" className="drawer-title">
          {bookingRequestLabel(item.eventType, null)}
        </h2>
        <div className="event-drawer-context">
          <span>{item.organizerName || "Organizer unavailable"}</span>
          <BookingStatusBadge
            status={item.status}
            milestone={item.salesMilestone}
          />
        </div>
        <Tabs
          role="tablist"
          variant="underline"
          className="event-drawer-tabs"
          active={pageTab}
          onChange={setPageTab}
          aria-label="Booking sections"
          items={sections}
        />
        <div
          key={section.value}
          ref={pageTab === "quotation" ? quotationPanel : undefined}
          id={section.panelId}
          role="tabpanel"
          tabIndex={0}
          aria-labelledby={section.id}
          className="event-drawer-panel"
        >
          {pageTab === "overview" && (
            <>
              <div className="booking-details-overview">
                <section
                  className="booking-details-schedule"
                  aria-label="Requested schedule"
                >
                  <div className="booking-details-heading">
                    <div>
                      <h3>Requested schedule</h3>
                      {hasTimes && (
                        <p className="booking-details-zone">{item.timeZone}</p>
                      )}
                    </div>
                    <div className="booking-details-next">
                      {quoteState === "loading" ? (
                        <p role="status">Checking for a quotation…</p>
                      ) : quoteState === "available" ? (
                        <Button
                          onClick={() => {
                            focusQuotation.current = true;
                            setPageTab("quotation");
                          }}
                        >
                          View quotation
                        </Button>
                      ) : (
                        <>
                          {quoteState === "missing" && <p>No quotation yet</p>}
                          {quoteState === "unavailable" && (
                            <p>Unable to check for a quotation</p>
                          )}
                          {onOpenChat && (
                            <Button
                              variant="secondary"
                              icon="message"
                              onClick={() => onOpenChat(item.reference)}
                            >
                              Open chat
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {days.length > 0 ? (
                    days.map((day) => (
                      <RequestedDay
                        key={day.date}
                        item={item}
                        day={day}
                        editable={!terminal && !day.eventDayId}
                        showOrganizerSchedule={hasOrganizerSchedule}
                        onSaved={onSaved}
                      />
                    ))
                  ) : (
                    <RequestDate
                      date={
                        item.inquiryDetails?.dateFlexible
                          ? null
                          : item.preferredDate
                      }
                      fallback={
                        item.inquiryDetails?.dateFlexible
                          ? "Flexible date"
                          : "Date not provided"
                      }
                    >
                      {item.inquiryDetails?.datePreference && (
                        <p>{item.inquiryDetails.datePreference}</p>
                      )}
                      {item.startsAt && (
                        <p>
                          Requested start ·{" "}
                          {bookingDateTime(item.startsAt, item.timeZone)}
                        </p>
                      )}
                      {item.endsAt && (
                        <p>
                          Requested end ·{" "}
                          {bookingDateTime(item.endsAt, item.timeZone)}
                        </p>
                      )}
                    </RequestDate>
                  )}
                  {!terminal && hasRequestedDate && (
                    <p className="booking-details-note">
                      Requested dates are preferences and aren’t reserved.
                    </p>
                  )}
                  {!hasOrganizerSchedule && (
                    <p className="requested-day-operational">
                      Organizer schedule · Not scheduled
                    </p>
                  )}
                </section>
                <BookingOverview item={item} />
                <div className="booking-details-more">
                  <details className="inquiry-brief-details">
                    <summary>
                      <Icon name="clipboard" size={17} /> Original request{" "}
                      <Icon name="chevron" size={16} />
                    </summary>
                    <h3>Contact information</h3>
                    {contactName || phoneNumber ? (
                      <dl>
                        {contactName && (
                          <Detail label="Contact person">{contactName}</Detail>
                        )}
                        {phoneNumber && (
                          <Detail label="Phone number">{phoneNumber}</Detail>
                        )}
                      </dl>
                    ) : (
                      <p>Contact information unavailable.</p>
                    )}
                    <h3>Intake answers</h3>
                    <div className="booking-details-intake">
                      <dl>
                        {item.estimatedDuration && (
                          <Detail label="Estimated length">
                            {durationLabel(
                              item.estimatedDuration,
                              item.estimatedDurationDays,
                            )}
                          </Detail>
                        )}
                        {item.preferredVenueLocation?.trim() && (
                          <Detail label="Preferred venue">
                            {item.preferredVenueLocation}
                          </Detail>
                        )}
                        {item.specialRequests?.trim() && (
                          <Detail label="Special requests">
                            {item.specialRequests}
                          </Detail>
                        )}
                      </dl>
                      <BookingIntake
                        requestedServices={item.requestedServices}
                        budget={budget ? formatBudget(budget) : null}
                      />
                      <InquirySelections details={item.inquiryDetails} />
                      <p className="booking-details-empty">
                        No intake answers provided.
                      </p>
                    </div>
                  </details>
                  <BookingStatusHistory
                    id={item.id}
                    admin={false}
                    revision={item.updatedAt}
                    timeZone={item.timeZone}
                    className="inquiry-brief-details booking-history"
                    summary={
                      <>
                        <Icon name="clock" size={17} /> Request history{" "}
                        <Icon name="chevron" size={16} />
                      </>
                    }
                  />
                </div>
              </div>
              <p className="booking-details-record">
                {item.reference} · Submitted{" "}
                {bookingDateTime(item.submittedAt, item.timeZone)}
              </p>
              {requestActions}
            </>
          )}
          {pageTab === "package" && (
            <BookingPackage id={item.id} admin={false} />
          )}
          {pageTab === "quotation" && (
            <Quotations bookingId={item.id} admin={false} />
          )}
        </div>
      </div>
    </NativeDialog>,
    document.body,
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function RequestDate({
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

function requestedTime(value: string, day: string, timeZone: string) {
  const local = localInput(value, timeZone);

  return local.slice(0, 10) === day
    ? formatClockTime(local.slice(11))
    : bookingDateTime(value, timeZone);
}

function OperationalSchedule({
  day,
  timeZone,
}: {
  day: BookingDay;
  timeZone: string;
}) {
  const schedule = day.operationalSchedule;

  if (!schedule)
    return day.eventDayId ? "Schedule unavailable" : "Not scheduled";

  const status =
    schedule.status === "cancelled"
      ? "Cancelled"
      : schedule.status === "scheduled"
        ? "Scheduled"
        : schedule.status;

  return (
    <>
      {schedule.id !== day.eventDayId && "Moved · "}
      {status} · {bookingDateTime(schedule.startsAt, timeZone)} to{" "}
      {requestedTime(
        schedule.endsAt,
        localInput(schedule.startsAt, timeZone).slice(0, 10),
        timeZone,
      )}
    </>
  );
}

function RequestedDay({
  item,
  day,
  editable,
  showOrganizerSchedule,
  onSaved,
}: {
  item: BookingRequest;
  day: BookingDay;
  editable: boolean;
  showOrganizerSchedule: boolean;
  onSaved: (item: BookingRequest) => void;
}) {
  const { notify, notifyError } = useNotifications();
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreEditFocus = useRef(false);
  const initialStart = localInput(day.startsAt, item.timeZone),
    initialEnd = localInput(day.endsAt, item.timeZone);
  const [start, setStart] = useState(initialStart.slice(11));
  const [end, setEnd] = useState(initialEnd.slice(11));
  const [nextDay, setNextDay] = useState(
    !!initialEnd && initialEnd.slice(0, 10) !== day.date,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const dirty = useRef(false);

  const resetTimes = (saved: typeof day) => {
    const savedStart = localInput(saved.startsAt, item.timeZone),
      savedEnd = localInput(saved.endsAt, item.timeZone);
    setStart(savedStart.slice(11));
    setEnd(savedEnd.slice(11));
    setNextDay(!!savedEnd && savedEnd.slice(0, 10) !== saved.date);
    dirty.current = false;
  };

  useEffect(() => {
    if (!dirty.current) resetTimes(day);
  }, [day.startsAt, day.endsAt, day.date, item.timeZone]);

  useEffect(() => {
    if (!editing && !busy && restoreEditFocus.current) {
      restoreEditFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing, busy]);

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStale(false);
    setBusy(true);

    try {
      if (!start || !end) throw new Error("Enter both start and end times.");

      const date = new Date(`${day.date}T00:00:00Z`);

      if (nextDay) date.setUTCDate(date.getUTCDate() + 1);

      const startsAt = zonedInstant(`${day.date}T${start}`, item.timeZone),
        endsAt = zonedInstant(
          `${date.toISOString().slice(0, 10)}T${end}`,
          item.timeZone,
        );

      if (endsAt <= startsAt)
        throw new Error(
          "End time must be after start time. Select next day for an overnight event.",
        );

      const result = await updateRequestedDayTimes(item.id, day.date, {
        startsAt,
        endsAt,
        expectedUpdatedAt: item.updatedAt,
      });
      dirty.current = false;
      onSaved(result.bookingRequest);
      restoreEditFocus.current = true;
      setEditing(false);
      notify("Requested-day times saved.");
    } catch (cause) {
      setStale(cause instanceof ApiError && cause.status === 409);
      setError(notifyError(cause, "Unable to save times."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="requested-day">
      <div className="requested-day-heading">
        <RequestDate date={day.date}>
          <p>
            {day.startsAt && day.endsAt
              ? `${requestedTime(day.startsAt, day.date, item.timeZone)} to ${requestedTime(day.endsAt, day.date, item.timeZone)}`
              : "Requested times not provided"}
          </p>
        </RequestDate>
        {editable && (
          <Button
            ref={editButton}
            variant="secondary"
            size="small"
            aria-expanded={editing}
            aria-label={`${editing ? "Cancel edit" : "Edit times"} for ${bookingDate(day.date)}`}
            disabled={busy}
            onClick={() => {
              resetTimes(day);
              setError("");
              setStale(false);
              setEditing(!editing);
            }}
          >
            {editing ? "Cancel edit" : "Edit times"}
          </Button>
        )}
      </div>
      {showOrganizerSchedule && (
        <p className="requested-day-operational">
          Organizer schedule ·{" "}
          <OperationalSchedule day={day} timeZone={item.timeZone} />
        </p>
      )}
      {editable && editing && (
        <form className="requested-day-form" onSubmit={save}>
          <fieldset disabled={busy}>
            <div className="requested-day-times">
              <FormField label="Start time">
                {(props) => (
                  <Input
                    {...props}
                    type="time"
                    required
                    value={start}
                    onChange={(e) => {
                      dirty.current = true;
                      setStart(e.target.value);
                    }}
                  />
                )}
              </FormField>
              <FormField label="End time">
                {(props) => (
                  <Input
                    {...props}
                    type="time"
                    required
                    value={end}
                    onChange={(e) => {
                      dirty.current = true;
                      setEnd(e.target.value);
                    }}
                  />
                )}
              </FormField>
            </div>
            <label className="requested-day-next">
              <Input
                variant="plain"
                type="checkbox"
                checked={nextDay}
                onChange={(e) => {
                  dirty.current = true;
                  setNextDay(e.target.checked);
                }}
              />{" "}
              <span>End on the next day</span>
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="requested-day-actions">
              {stale && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    setBusy(true);

                    try {
                      const result = await getMyBookingRequest(item.id);

                      const refreshed =
                        result.bookingRequest.requestedDays?.find(
                          (entry) => entry.date === day.date,
                        );

                      if (refreshed) resetTimes(refreshed);

                      onSaved(result.bookingRequest);
                      setStale(false);
                      setError("");
                      notify("Saved times refreshed.", "info");
                    } catch (cause) {
                      setError(
                        notifyError(cause, "Unable to refresh request."),
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Refresh saved times
                </Button>
              )}
              <Button type="submit" disabled={stale}>
                {busy ? "Saving…" : "Save times"}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </article>
  );
}
