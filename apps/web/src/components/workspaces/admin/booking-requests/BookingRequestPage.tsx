import {
  useBlockedLineId,
  useWriteAccess,
} from "../../organizer/subscription/write-access";
import {
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { AdminBookingStatusHistory } from "./AdminBookingStatusHistory";
import { BookingStatusEditor } from "./BookingStatusEditor";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import {
  Button,
  Icon,
  PageHeader,
  Select,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import {
  LOGIN_PATH,
  rememberLoginContinuation,
} from "../../../../lib/navigation/login-continuation";
import {
  getAdminBookingRequest,
  type BookingRequest,
} from "../../../../lib/data/booking-requests/requests";
import {
  getInquiryWorkflow,
  updateInquiryWorkflow,
} from "../../../../lib/data/booking-requests/inquiry-workflow";
import { ApiError } from "../../../../lib/http/request";
import { useRequestGeneration } from "../../../../lib/pagination/use-request-generation";
import {
  bookingDate,
  BookingStatusBadge,
} from "../../../booking-requests/BookingRequestDisplay";
import { BookingOverview } from "../../../booking-requests/BookingOverview";
import { InquiryDayDecision } from "../../../booking-requests/InquiryDayDecision";
import { InquiryDayActionDialog } from "../../organizer/operations/InquiryDayActionDialog";
import { canPlanDays } from "../../../booking-requests/planning-access";
import { focusPlanningControl } from "../../../booking-requests/planning-focus";
import { firstName } from "../../../../lib/utils/formatting/name";
import {
  InquiryDayEditor,
  type DayEditorNavigation,
} from "../../../booking-requests/InquiryDayEditor";
import { BookingPackage } from "../../../booking-requests/BookingPackage";
import { Quotations } from "../../../quotations/Quotations";
import { AdminEventDays } from "../event-days/AdminEventDays";

function AdminDaySelection({
  booking,
  dayId,
  onSaved,
  navigationRef,
}: {
  booking: BookingRequest;
  dayId: string;
  onSaved: () => void;
  navigationRef: Ref<DayEditorNavigation>;
}) {
  const { manageBlocked } = useWriteAccess();
  const lineId = useBlockedLineId();
  const { notifyError } = useNotifications();
  const generation = useRequestGeneration();
  const saving = useRef(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const [workflow, setWorkflow] = useState<InquiryWorkflow>();
  const [editing, setEditing] = useState(false);
  const [declining, setDeclining] = useState(false);
  const declineOpener = useRef<{
    button: HTMLButtonElement;
    tab: HTMLElement | null;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);

  useEffect(
    () => () => {
      generation.bump();
    },
    [generation],
  );

  const load = useCallback(async () => {
    const ticket = generation.bump();
    setBusy(true);
    setError("");

    try {
      const next = await getInquiryWorkflow(booking.organizerId, booking.id);

      if (!generation.isCurrent(ticket)) return;

      setWorkflow(next);
      setConflict(false);
    } catch (cause) {
      if (generation.isCurrent(ticket))
        setError(notifyError(cause, "Unable to load day planning."));
    } finally {
      if (generation.isCurrent(ticket)) setBusy(false);
    }
  }, [booking.organizerId, booking.id, generation, notifyError]);

  useEffect(() => {
    void load();
  }, [load]);

  function closeEditor() {
    setEditing(false);
    setError("");
    requestAnimationFrame(() => editButton.current?.focus());
  }

  function closeDecline() {
    const opener = declineOpener.current;
    setDeclining(false);
    requestAnimationFrame(() =>
      focusPlanningControl(opener?.button, opener?.tab),
    );
  }

  async function save(action: InquiryWorkflowAction) {
    if (
      !workflow ||
      busy ||
      saving.current ||
      conflict ||
      !("eventDayId" in action) ||
      action.eventDayId !== dayId
    )
      return;

    const ticket = generation.current();
    const signature = JSON.stringify([
      workflow.revision,
      workflow.bookingRevision,
      action,
    ]);

    if (attempt.current?.signature !== signature)
      attempt.current = { signature, id: crypto.randomUUID() };

    saving.current = true;
    setBusy(true);
    setError("");

    try {
      const next = await updateInquiryWorkflow(
        booking.organizerId,
        booking.id,
        attempt.current.id,
        workflow.revision,
        workflow.bookingRevision,
        action,
      );

      if (!generation.isCurrent(ticket)) return;

      attempt.current = null;
      setWorkflow(next);

      if (editing) closeEditor();

      if (declining) closeDecline();

      onSaved();
    } catch (cause) {
      if (!generation.isCurrent(ticket)) return;

      setConflict(cause instanceof ApiError && cause.status === 409);
      setError(notifyError(cause, "Unable to save day selections."));
    } finally {
      saving.current = false;

      if (generation.isCurrent(ticket)) setBusy(false);
    }
  }

  const day = workflow?.days.find(({ id }) => id === dayId);

  const editable =
    workflow && canPlanDays(workflow) && day?.status === "requested";

  const feedback = error && (
    <div role="alert">
      <p>{error}</p>
      {conflict && (
        <Button variant="link" pending={busy} onClick={() => void load()}>
          Load latest day
        </Button>
      )}
    </div>
  );

  function editDay() {
    setError("");
    setEditing(true);
  }

  return (
    <section aria-label="Day selections">
      {!workflow &&
        (busy ? (
          <p role="status">Loading day planning…</p>
        ) : (
          feedback || (
            <Button variant="secondary" onClick={() => void load()}>
              Retry day planning
            </Button>
          )
        ))}
      {workflow && day && !editing && (
        <InquiryDayDecision
          lineId={lineId}
          manageBlocked={manageBlocked}
          day={day}
          decision={workflow.dayDecisions.find(
            ({ eventDayId }) => eventDayId === dayId,
          )}
          pending={busy || conflict}
          confirming={confirming}
          canDecide={!!editable}
          feedback={declining ? null : feedback}
          onEdit={editDay}
          onConfirm={() => {
            setConfirming(true);
            void save({ kind: "confirm_day", eventDayId: dayId }).finally(() =>
              setConfirming(false),
            );
          }}
          onDecline={(button) => {
            const tabId = button
              .closest('[role="tabpanel"]')
              ?.getAttribute("aria-labelledby");
            declineOpener.current = {
              button,
              tab: tabId ? document.getElementById(tabId) : null,
            };
            setError("");
            setDeclining(true);
          }}
        />
      )}
      {editable && !editing && (
        <Button
          ref={editButton}
          variant="secondary"
          icon="edit"
          disabled={busy || conflict}
          onClick={editDay}
        >
          Edit day selections
        </Button>
      )}
      {editing && workflow && editable && (
        <InquiryDayEditor
          manageBlocked={manageBlocked}
          organizerId={booking.organizerId}
          inquiryId={booking.id}
          day={day}
          move={false}
          state={workflow}
          pending={busy}
          feedback={feedback}
          navigationRef={navigationRef}
          onCancel={closeEditor}
          onSave={(action) => void save(action)}
        />
      )}
      {editing && !editable && <p>This day is read-only.</p>}
      {declining && workflow && day && (
        <InquiryDayActionDialog
          kind="decline"
          day={day}
          last={
            !workflow.days.some(
              ({ id, status }) =>
                id !== day.id &&
                ["requested", "scheduled", "postponed"].includes(status),
            )
          }
          customerName={firstName(booking.inquiryDetails.contact.name ?? "")}
          pending={busy}
          feedback={feedback}
          onSave={(action) => void save(action)}
          onClose={() => {
            setError("");
            closeDecline();
          }}
        />
      )}
    </section>
  );
}

export function BookingRequestPage({
  bookingRequestId,
}: {
  bookingRequestId: string;
}) {
  const { notifyError } = useNotifications();
  const [item, setItem] = useState<BookingRequest | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [editStatus, setEditStatus] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [proposalRevision, setProposalRevision] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const changeStatusButton = useRef<HTMLButtonElement>(null);
  const historySummary = useRef<HTMLElement>(null);
  const [pageTab, setPageTab] = useState("details");
  const [eventDayId, setEventDayId] = useState("");
  const dayEditor = useRef<DayEditorNavigation>(null);
  const detailsPanelId = "booking-request-details-panel";
  const packagePanelId = "booking-request-package-panel";
  const quotationPanelId = "booking-request-quotation-panel";
  const generation = useRequestGeneration();
  const readOnly = !!item && !!inquiryTerminalState(item);

  const day =
    item?.eventDays.find(({ id }) => id === eventDayId) ?? item?.eventDays[0];

  const canChangeStatus = pageTab === "details" && item && !readOnly;

  const refresh = useCallback(async () => {
    const current = generation.bump();
    setRefreshing(true);
    setError("");
    setNeedsSignIn(false);

    try {
      const result = await getAdminBookingRequest(bookingRequestId);

      if (!generation.isCurrent(current))
        throw new Error(
          "The request changed while refreshing. Please try again.",
        );

      const next = result.bookingRequest;
      setItem((current) =>
        current?.id === next.id && current.updatedAt > next.updatedAt
          ? current
          : next,
      );
    } catch (cause) {
      if (generation.isCurrent(current)) {
        setNeedsSignIn(cause instanceof ApiError && cause.status === 401);
        setError(
          cause instanceof ApiError && cause.status === 404
            ? "This booking request was not found."
            : cause instanceof Error
              ? cause.message
              : "Unable to load this booking request.",
        );
      }

      throw cause;
    } finally {
      if (generation.isCurrent(current)) setRefreshing(false);
    }
  }, [bookingRequestId, generation]);

  const refreshWithNotice = (fallback: string) => {
    const pending = refresh();
    const current = generation.current();
    void pending.catch((cause) => {
      if (generation.isCurrent(current)) notifyError(cause, fallback);
    });
  };

  useEffect(() => {
    setItem(null);
    setHistoryOpen(false);
    setEditStatus(false);
    setPageTab("details");
    const pending = refresh();
    const current = generation.current();
    void pending.catch((cause) => {
      if (generation.isCurrent(current))
        notifyError(cause, "Unable to load this booking request.");
    });

    return () => {
      generation.bump();
    };
  }, [refresh, notifyError, generation]);

  return (
    <div className="booking-request-page">
      <nav className="booking-request-nav" aria-label="Booking navigation">
        <a href="/app/bookings" className="booking-request-back">
          <Icon name="chevron" size={15} />
          Back to booking requests
        </a>
        <Button
          variant="link"
          disabled={refreshing || savingStatus}
          onClick={() => {
            setEditStatus(false);
            refreshWithNotice("Unable to refresh this booking request.");
          }}
        >
          {refreshing && item ? "Refreshing…" : "Refresh request and days"}
        </Button>
      </nav>
      {!item && !error && <p role="status">Loading booking request…</p>}
      {error && (
        <section className="booking-request-load-error">
          <h1 className="page-title">Booking request</h1>
          <p role="alert">{error}</p>
          {needsSignIn && (
            <a
              className="booking-request-back"
              href={LOGIN_PATH}
              onClick={(event) => {
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;

                event.preventDefault();
                rememberLoginContinuation(
                  `${window.location.pathname}${window.location.search}${window.location.hash}`,
                );
                window.location.assign(LOGIN_PATH);
              }}
            >
              Sign in again
            </a>
          )}
          <Button
            variant="secondary"
            disabled={refreshing}
            onClick={() =>
              refreshWithNotice("Unable to refresh this booking request.")
            }
          >
            {refreshing ? "Refreshing…" : "Try again"}
          </Button>
        </section>
      )}
      {item && !error && (
        <>
          <div className="booking-request-heading">
            <PageHeader title={`${item.eventType} booking request`} />
            <div className="booking-request-status-row">
              <BookingStatusBadge
                status={item.status}
                milestone={item.salesMilestone}
                eventDays={item.eventDays}
              />
              {canChangeStatus && !editStatus && (
                <Button
                  ref={changeStatusButton}
                  variant="secondary"
                  size="small"
                  disabled={savingStatus || refreshing}
                  onClick={() => setEditStatus(true)}
                >
                  Change status
                </Button>
              )}
            </div>
            {pageTab === "details" && (
              <>
                {editStatus && canChangeStatus && (
                  <div inert={refreshing || undefined}>
                    <BookingStatusEditor
                      key={`${item.id}:${item.status}`}
                      item={item}
                      onClose={() => {
                        setEditStatus(false);
                        requestAnimationFrame(() =>
                          changeStatusButton.current?.focus(),
                        );
                      }}
                      onBusyChange={setSavingStatus}
                      onSaved={(updated) => {
                        generation.bump();
                        setItem(updated);
                        setEditStatus(false);
                        setHistoryOpen(true);
                        historySummary.current?.focus();
                      }}
                    />
                  </div>
                )}
                <details
                  className="booking-request-history"
                  open={historyOpen}
                  onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
                >
                  <summary ref={historySummary}>Status history</summary>
                  {historyOpen && (
                    <AdminBookingStatusHistory
                      id={item.id}
                      revision={item.updatedAt}
                      timeZone={item.timeZone}
                    />
                  )}
                </details>
              </>
            )}
          </div>
          <Tabs
            role="tablist"
            variant="underline"
            className="booking-request-tabs"
            active={pageTab}
            onChange={(tab) => {
              if (tab === pageTab) return;

              const proceed = () => {
                setEditStatus(false);
                setPageTab(tab);
              };

              if (dayEditor.current) dayEditor.current.requestLeave(proceed);
              else proceed();
            }}
            aria-label="Booking sections"
            items={[
              {
                value: "details",
                label: "Details",
                id: "booking-tab-details",
                panelId: detailsPanelId,
                disabled: savingStatus && pageTab !== "details",
              },
              {
                value: "package",
                label: "Package",
                id: "booking-tab-package",
                panelId: packagePanelId,
                disabled: savingStatus && pageTab !== "package",
              },
              {
                value: "quotation",
                label: "Quotation",
                id: "booking-tab-quotation",
                panelId: quotationPanelId,
                disabled: savingStatus && pageTab !== "quotation",
              },
            ]}
          />
          {pageTab === "details" && (
            <div
              id={detailsPanelId}
              role="tabpanel"
              tabIndex={0}
              aria-labelledby="booking-tab-details"
            >
              <section
                className="booking-request-overview"
                aria-labelledby="request-overview-title"
                aria-busy={savingStatus || refreshing}
              >
                <h2 id="request-overview-title">Request details</h2>
                <BookingOverview item={item} showPlanningNotes />
                {!readOnly && (
                  <p className="booking-request-overview-note">
                    Requested dates alone are not reserved. Processing does not
                    confirm the booking.
                  </p>
                )}
              </section>
              <AdminEventDays key={item.id} booking={item} />
            </div>
          )}
          {pageTab === "package" && day && (
            <Select
              aria-label="Event day"
              value={day.id}
              onChange={(event) => {
                const next = event.target.value;

                if (dayEditor.current) {
                  event.target.value = day.id;
                  dayEditor.current.requestLeave(() => setEventDayId(next));
                } else {
                  setEventDayId(next);
                }
              }}
            >
              {item.eventDays.map(({ id, date }, index) => (
                <option key={id} value={id}>
                  Day {index + 1} · {bookingDate(date)}
                </option>
              ))}
            </Select>
          )}
          {pageTab === "package" && (
            <div
              id={packagePanelId}
              role="tabpanel"
              tabIndex={0}
              aria-labelledby="booking-tab-package"
            >
              {day ? (
                <>
                  {!readOnly && day.status === "requested" && (
                    <AdminDaySelection
                      key={day.id}
                      booking={item}
                      dayId={day.id}
                      navigationRef={dayEditor}
                      onSaved={() => {
                        setProposalRevision((value) => value + 1);
                        refreshWithNotice("Unable to refresh the booking.");
                      }}
                    />
                  )}
                  <BookingPackage
                    key={`${day.id}:${proposalRevision}`}
                    id={item.id}
                    eventDayId={day.id}
                    admin
                    refreshBooking={refresh}
                    editable={!readOnly && day.status === "requested"}
                    onChanged={() => {
                      setProposalRevision((value) => value + 1);
                      refreshWithNotice("Unable to refresh the booking.");
                    }}
                  />
                </>
              ) : (
                <p>No event days are available.</p>
              )}
            </div>
          )}
          {pageTab === "quotation" && (
            <div
              id={quotationPanelId}
              role="tabpanel"
              tabIndex={0}
              aria-labelledby="booking-tab-quotation"
            >
              {day ? (
                <Quotations
                  bookingId={item.id}
                  admin
                  organizerId={item.organizerId}
                  days={item.eventDays}
                  readOnly={
                    readOnly && inquiryTerminalState(item) !== "confirmed"
                  }
                  planningRevision={proposalRevision}
                  timeZone={item.timeZone}
                  onOpenPlanning={(id) => {
                    if (id) setEventDayId(id);

                    setPageTab("package");
                  }}
                />
              ) : (
                <p>No event days are available.</p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
