import "../../styles/booking-requests/event-drawer.css";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  Button,
  FormField,
  Icon,
  Input,
  NativeDialog,
  notificationErrorMessage,
  Select,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  getMyBookingRequest,
  updateRequestedDayTimes,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import { ApiError } from "../../lib/http/request";
import { getLatestSentQuotation } from "../../lib/services/quotations/latest-sent-quotation";
import {
  localInput,
  zonedInstant,
} from "../../lib/utils/event-days/event-day-time";
import { Quotations } from "../quotations/Quotations";
import { BookingOverview } from "./BookingOverview";
import { BookingPackage } from "./BookingPackage";
import {
  BookingEventDate,
  BookingEventDays,
  CurrentPackage,
  requestedSummary,
  bookingDate,
  bookingDateTime,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";
import { BookingStatusHistory } from "./BookingStatusHistory";

const sections = [
  { value: "overview", label: "Overview" },
  { value: "package", label: "Package" },
  { value: "quotation", label: "Quotation" },
].map((section) => ({
  ...section,
  id: `booking-details-tab-${section.value}`,
  panelId: `booking-details-panel-${section.value}`,
}));

export function BookingDetails({
  item,
  initialSection = "overview",
  initialQuotationDayId,
  onClose,
  onRestoreFocus,
  onOpenChat,
  onSaved,
  requestActions,
}: {
  item: BookingRequest;
  initialSection?: "overview" | "quotation";
  initialQuotationDayId?: string;
  onClose: () => void;
  onRestoreFocus: () => void;
  onOpenChat?: (bookingId: string) => void;
  onSaved: (item: BookingRequest) => void;
  requestActions: ReactNode;
}) {
  const [pageTab, setPageTab] = useState<string>(initialSection);

  const [selection, setSelection] = useState(() => ({
    dayId: initialQuotationDayId,
    findingQuotation:
      initialSection === "quotation" && item.eventDays.length > 1,
  }));

  const orderedDays = useMemo(
    () => [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date)),
    [item.eventDays],
  );

  const selectedDay =
    orderedDays.find((day) => day.id === selection.dayId) ?? orderedDays[0];

  const [quoteState, setQuoteState] = useState<
    "loading" | "available" | "missing" | "unavailable"
  >("loading");
  const terminal = inquiryTerminalState(item);
  const dialog = useRef<HTMLDialogElement>(null);
  const quotationPanel = useRef<HTMLDivElement>(null);
  const focusQuotation = useRef(initialSection === "quotation");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();

    return () => {
      element?.close();
      onRestoreFocus();
    };
  }, [onRestoreFocus]);

  useEffect(() => {
    if (!selection.findingQuotation || !selectedDay) return;

    let active = true;
    const preferredDayId = selectedDay.id;

    async function findQuotationDay() {
      const dayIds = new Set([
        preferredDayId,
        ...orderedDays.map(({ id }) => id),
      ]);

      let dayId = preferredDayId;

      for (const candidateId of dayIds) {
        const quote = await getLatestSentQuotation(
          item.id,
          false,
          candidateId,
        ).catch(() => null);

        if (!active) return;

        if (quote) {
          dayId = candidateId;
          break;
        }
      }

      setSelection((current) =>
        current.findingQuotation ? { dayId, findingQuotation: false } : current,
      );
    }

    void findQuotationDay();

    return () => {
      active = false;
    };
  }, [item.id, orderedDays, selectedDay, selection.findingQuotation]);

  useEffect(() => {
    if (pageTab !== "overview") return;

    let active = true;

    if (!selectedDay) {
      setQuoteState("missing");

      return;
    }

    setQuoteState("loading");
    void getLatestSentQuotation(item.id, false, selectedDay.id).then(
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
  }, [item.id, pageTab, selectedDay?.id]);

  useEffect(() => {
    if (pageTab === "quotation" && focusQuotation.current) {
      quotationPanel.current?.focus();
      focusQuotation.current = false;
    }
  }, [pageTab]);

  const section = sections.find(({ value }) => value === pageTab)!;

  const currentDays = item.eventDays.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );

  const changedDays = item.eventDays.filter(
    ({ status }) => status !== "requested" && status !== "scheduled",
  );

  const days = [...currentDays, ...changedDays];
  const scheduleHeading =
    terminal === "confirmed" || changedDays.length > 0
      ? "Current schedule"
      : "Planned schedule";

  const details = item.inquiryDetails;
  const { name: contactName, phoneNumber } = details.contact;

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
            eventDays={item.eventDays}
          />
        </div>
        <Tabs
          role="tablist"
          variant="underline"
          className="event-drawer-tabs"
          active={pageTab}
          onChange={(tab) => {
            setPageTab(tab);

            if (tab !== "quotation") {
              setSelection((current) =>
                current.findingQuotation
                  ? { ...current, findingQuotation: false }
                  : current,
              );
            }
          }}
          aria-label="Booking sections"
          items={sections}
        />
        {item.eventDays.length > 0 && (
          <FormField label="Event day" className="event-drawer-day">
            {(props) => (
              <Select
                {...props}
                value={selectedDay?.id ?? ""}
                onChange={(event) =>
                  setSelection({
                    dayId: event.target.value,
                    findingQuotation: false,
                  })
                }
              >
                {orderedDays.map((day) => (
                  <option key={day.id} value={day.id}>
                    {bookingDate(day.date)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        )}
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
                  aria-label={scheduleHeading}
                >
                  <div className="booking-details-heading">
                    <div>
                      <h3>{scheduleHeading}</h3>
                      {days.some(
                        ({ startsAt, endsAt }) => startsAt || endsAt,
                      ) && (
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
                              onClick={() => onOpenChat(item.id)}
                            >
                              Open chat
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {days.length > 0 ? (
                    <>
                      {terminal === "confirmed" && !currentDays.length && (
                        <p>No days are currently scheduled.</p>
                      )}
                      <BookingEventDays
                        days={days}
                        timeZone={item.timeZone}
                        renderActions={(day) =>
                          !terminal &&
                          day.status === "requested" && (
                            <EditRequestedDayTimes
                              item={item}
                              day={day}
                              onSaved={onSaved}
                            />
                          )
                        }
                      />
                    </>
                  ) : (
                    <BookingEventDate
                      date={null}
                      fallback={requestedSummary(item)}
                    ></BookingEventDate>
                  )}
                </section>
                <BookingOverview item={item} />
                <CurrentPackage booking={item} />
                <div className="booking-details-more">
                  <details className="inquiry-brief-details">
                    <summary>
                      <Icon name="clipboard" size={17} /> Request details{" "}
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
                        <Detail label="Special requests">
                          {details.notes || "None"}
                        </Detail>
                      </dl>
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
                Submitted {bookingDateTime(item.submittedAt, item.timeZone)}
              </p>
              {requestActions}
            </>
          )}
          {pageTab === "package" && selectedDay && (
            <BookingPackage
              id={item.id}
              eventDayId={selectedDay.id}
              admin={false}
            />
          )}
          {pageTab === "quotation" &&
            selectedDay &&
            (selection.findingQuotation ? (
              <p role="status">Finding a quotation…</p>
            ) : (
              <Quotations
                bookingId={item.id}
                eventDayId={selectedDay.id}
                eventDate={selectedDay.date}
                admin={false}
              />
            ))}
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

function EditRequestedDayTimes({
  item,
  day,
  onSaved,
}: {
  item: BookingRequest;
  day: BookingEventDay;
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
  const [draftRevision, setDraftRevision] = useState(item.updatedAt);
  const bookingChanged = draftRevision !== item.updatedAt;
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

    if (busy || stale || bookingChanged) return;

    setError("");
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

      const result = await updateRequestedDayTimes(item.id, day.id, {
        startsAt,
        endsAt,
        expectedUpdatedAt: draftRevision,
      });
      dirty.current = false;
      onSaved(result.bookingRequest);
      restoreEditFocus.current = true;
      setEditing(false);
      notify("Requested-day times saved.");
    } catch (cause) {
      setStale(cause instanceof ApiError && cause.status === 409);
      setError(notificationErrorMessage(cause, "Unable to save times."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="requested-day-editor">
      <Button
        ref={editButton}
        variant="secondary"
        size="small"
        aria-expanded={editing}
        aria-label={`${editing ? "Cancel edit" : "Edit times"} for ${bookingDate(day.date)}`}
        disabled={busy}
        onClick={() => {
          resetTimes(day);
          setDraftRevision(item.updatedAt);
          setError("");
          setStale(false);
          setEditing(!editing);
        }}
      >
        {editing ? "Cancel edit" : "Edit times"}
      </Button>
      {editing && (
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
            {bookingChanged && !error && (
              <p role="status">
                This booking changed. Refresh saved times before saving.
              </p>
            )}
            <div className="requested-day-actions">
              {(stale || bookingChanged) && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    setBusy(true);

                    try {
                      const result = await getMyBookingRequest(item.id);

                      const refreshed = result.bookingRequest.eventDays.find(
                        (entry) =>
                          entry.id === day.id && entry.status === "requested",
                      );

                      if (refreshed) {
                        resetTimes(refreshed);
                        setDraftRevision(result.bookingRequest.updatedAt);
                      }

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
              <Button type="submit" disabled={stale || bookingChanged}>
                {busy ? "Saving…" : "Save times"}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
