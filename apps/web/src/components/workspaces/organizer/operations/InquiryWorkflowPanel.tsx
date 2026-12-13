import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Button,
  FormField,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import {
  noInquiryPlanning,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { MAX_BOOKING_REASON_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { InquiryDayEditor } from "./InquiryDayEditor";
import { InquiryInlinePlanning } from "./InquiryInlinePlanning";
import { InquiryOverviewWorkflow } from "./InquiryOverviewWorkflow";
import {
  getInquiryWorkflow,
  updateInquiryWorkflow,
} from "../../../../lib/data/booking-requests/inquiry-workflow";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { ApiError } from "../../../../lib/http/request";
import type { DayCommand } from "./InquiryPlanning";
import "../../../../styles/workspaces/organizer/inquiry-workflow.css";

export type WorkflowSection =
  | "check"
  | "days"
  | "agreement"
  | "follow-up"
  | `consultation:${string}`
  | "close"
  | "history";

type WorkflowProps = {
  organizerId: string;
  inquiryId: string;
  eventType: string;
  datePreference?: string | null;
  dateFlexible?: boolean;
  planningActive: boolean;
  planningRequest?: { dayId?: string };
  refreshVersion: number | string;
  onChange: () => void;
  children: (panels: {
    overview: ReactNode;
    planning: ReactNode;
    planningAvailable?: boolean;
    saving: boolean;
  }) => ReactNode;
};

function canOpenDayCommand(state: InquiryWorkflow, command: DayCommand) {
  if (
    !state.canManageDays ||
    (!state.planningAvailable && !state.terminalState)
  )
    return false;

  if (command.kind === "add") return !state.terminalState;

  if (command.kind === "cancel-booking")
    return state.terminalState === "confirmed";

  const status = state.days.find(({ id }) => id === command.dayId)?.status;

  if (command.kind === "edit" || command.kind === "remove")
    return !state.terminalState && status === "requested";

  return (
    state.terminalState === "confirmed" &&
    (status === "scheduled" ||
      (command.kind !== "postpone" && status === "postponed"))
  );
}

export default function InquiryWorkflowPanel(props: WorkflowProps) {
  return (
    <WorkflowContent
      key={`${props.organizerId}:${props.inquiryId}`}
      {...props}
    />
  );
}

function WorkflowContent({
  organizerId,
  inquiryId,
  eventType,
  datePreference,
  dateFlexible,
  planningActive,
  planningRequest,
  refreshVersion,
  onChange,
  children,
}: WorkflowProps) {
  const [dayCommand, setDayCommand] = useState<DayCommand>();
  const [selectedDayId, setSelectedDayId] = useState<string>();
  const planning = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (!planningRequest) return;

    setDayCommand(undefined);

    if (planningRequest.dayId) setSelectedDayId(planningRequest.dayId);
  }, [planningRequest]);

  useLayoutEffect(() => {
    const panel = planning.current;

    if (!planningActive || !panel || !dayCommand) return;

    if (panel.parentElement) panel.parentElement.scrollTop = 0;

    panel.focus({ preventScroll: true });
  }, [dayCommand, planningActive]);
  const [state, setState] = useState<InquiryWorkflow>();
  const [error, setError] = useState("");
  const [errorSection, setErrorSection] = useState<WorkflowSection>();
  const [busy, setBusy] = useState(false);
  const [planningSaving, setPlanningSaving] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const { notify, notifyError } = useNotifications();

  const [reloadAttempt, setReloadAttempt] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string>();
  const refreshKey = `${refreshVersion}:${reloadAttempt}`;
  const refreshing = loadedKey !== refreshKey;

  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  useEffect(() => {
    if (busy || historyBusy || !refreshing) return;

    let current = true;
    getInquiryWorkflow(organizerId, inquiryId).then(
      (next) => {
        if (!current) return;

        setState(next);
        setDayCommand((command) =>
          command && canOpenDayCommand(next, command) ? command : undefined,
        );
        setLoadedKey(refreshKey);
      },
      (cause) => {
        if (!current) return;

        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
          setState(undefined);

        setErrorSection(undefined);
        setError(notifyError(cause, "Unable to load inquiry workflow."));
        setLoadedKey(refreshKey);
      },
    );

    return () => {
      current = false;
    };
  }, [
    organizerId,
    inquiryId,
    busy,
    historyBusy,
    refreshKey,
    refreshing,
    notifyError,
  ]);

  function reload() {
    setError("");
    setErrorSection(undefined);
    setReloadAttempt((attempt) => attempt + 1);
  }

  async function save(section: WorkflowSection, action: InquiryWorkflowAction) {
    if (!state || locked.current || historyBusy || refreshing) return;

    const dayWrite = section === "days";
    const confirmedAction =
      action.kind === "move_day" ||
      action.kind === "postpone_day" ||
      action.kind === "cancel_day" ||
      action.kind === "cancel_booking";

    if (
      ((dayWrite || section === "check") && !state.canManageDays) ||
      (confirmedAction
        ? state.terminalState !== "confirmed"
        : state.terminalState)
    )
      return;

    setErrorSection(section);

    if (
      action.kind === "record_agreement" &&
      !Object.keys(action.scope).length
    ) {
      setError("Enter an agreed detail to save.");

      return false;
    }

    locked.current = true;
    setBusy(true);
    setError("");
    const ticket = generation.current;
    const key = JSON.stringify([state.revision, state.bookingRevision, action]);

    if (retry.current?.key !== key)
      retry.current = { key, id: crypto.randomUUID() };

    try {
      const next = await updateInquiryWorkflow(
        organizerId,
        inquiryId,
        retry.current.id,
        state.revision,
        state.bookingRevision,
        action,
      );

      if (ticket !== generation.current) return;

      retry.current = null;
      setState(next);

      if (dayWrite && dayCommand) setDayCommand(undefined);

      if (
        action.kind !== "record_check" &&
        (action.kind !== "save_day" || !action.dayId || dayCommand)
      )
        notify("Workflow saved.", "success");

      onChange();

      return true;
    } catch (cause) {
      if (ticket === generation.current)
        setError(
          notifyError(cause, "Unable to save. Your entries are still here."),
        );

      return false;
    } finally {
      if (ticket === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  async function moreHistory() {
    if (
      !state ||
      state.historyNextCursor === null ||
      refreshing ||
      historyBusy ||
      locked.current
    )
      return;

    const ticket = generation.current;
    setHistoryBusy(true);
    setError("");
    setErrorSection("history");

    try {
      const page = await getInquiryWorkflow(
        organizerId,
        inquiryId,
        state.historyNextCursor,
      );

      if (ticket === generation.current)
        setState((current) =>
          current
            ? {
                ...current,
                history: [...current.history, ...page.history],
                historyNextCursor: page.historyNextCursor,
              }
            : current,
        );
    } catch (cause) {
      if (ticket === generation.current)
        setError(notifyError(cause, "Unable to load more history."));
    } finally {
      if (ticket === generation.current) setHistoryBusy(false);
    }
  }

  if (!state) {
    const status = error ? (
      <div className="inquiry-workflow-error">
        <p role="alert">{error}</p>
        <Button variant="secondary" onClick={reload}>
          Reload workflow
        </Button>
      </div>
    ) : (
      <p role="status">Loading workflow…</p>
    );

    return children({ overview: status, planning: status, saving: false });
  }

  const readOnly = !!state.terminalState;
  const canManageConfirmed =
    state.canManageDays && state.terminalState === "confirmed";

  const day =
    dayCommand && "dayId" in dayCommand
      ? state.days.find(({ id }) => id === dayCommand.dayId)
      : undefined;

  const pending = busy || historyBusy || refreshing;

  const feedback = (section?: WorkflowSection) =>
    error && errorSection === section ? (
      <div className="inquiry-workflow-error">
        <p role="alert">{error}</p>
        <Button
          variant="secondary"
          size="small"
          pending={pending}
          onClick={reload}
        >
          Reload workflow
        </Button>
      </div>
    ) : null;

  const openDayCommand = (command: DayCommand | undefined) => {
    if (command && !canOpenDayCommand(state, command)) return;

    setDayCommand(command);

    if (errorSection === "days") setError("");
  };

  const planningContent = (
    <section
      className="inquiry-workflow"
      ref={planning}
      tabIndex={-1}
      aria-label="Event planning"
    >
      {feedback()}
      {readOnly && !canManageConfirmed && (
        <p className="inquiry-workflow-read-only">
          {state.terminalState === "cancelled" ||
          state.terminalState === "declined"
            ? `Planning is read-only for ${state.terminalState} inquiries.`
            : "Planning is read-only."}
        </p>
      )}
      <div hidden={!!dayCommand}>
        <InquiryInlinePlanning
          state={state}
          organizerId={organizerId}
          inquiryId={inquiryId}
          selectedDayId={selectedDayId}
          onSelectDay={setSelectedDayId}
          datePreference={datePreference}
          dateFlexible={dateFlexible}
          pending={pending}
          feedback={feedback("days")}
          onDayCommand={openDayCommand}
          onSavingChange={setPlanningSaving}
          onSave={(action) =>
            save(action.kind === "record_check" ? "check" : "days", action)
          }
          onChangeDates={(datesAreAlternatives) =>
            void save("days", {
              kind: "set_date_options",
              datesAreAlternatives,
            })
          }
        />
        {feedback("check")}
      </div>
      {dayCommand &&
        (day ||
          dayCommand.kind === "add" ||
          dayCommand.kind === "cancel-booking") && (
          <section className="planning-day-action">
            {dayCommand.kind === "add" ||
            dayCommand.kind === "edit" ||
            dayCommand.kind === "move" ? (
              <>
                <h2>
                  {dayCommand.kind === "add"
                    ? "Add event day"
                    : dayCommand.kind === "move"
                      ? "Move event day"
                      : "Edit event day"}
                </h2>
                {day && (
                  <p className="inquiry-secondary">{bookingDate(day.date)}</p>
                )}
                <InquiryDayEditor
                  organizerId={organizerId}
                  inquiryId={inquiryId}
                  state={state}
                  day={day}
                  move={dayCommand.kind === "move"}
                  pending={pending}
                  feedback={feedback("days")}
                  onSave={(action) => void save("days", action)}
                  onCancel={() => openDayCommand(undefined)}
                />
              </>
            ) : dayCommand.kind === "cancel-booking" ? (
              <>
                <h2>Cancel booking</h2>
                <p>
                  This cancels all scheduled and postponed days. The customer
                  will see the reason.
                </p>
                <form
                  className="planning-day-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const action = {
                      kind: "cancel_booking",
                      reason: String(
                        new FormData(event.currentTarget).get("reason") ?? "",
                      ).trim(),
                    } as const;

                    if (action.reason) void save("days", action);
                  }}
                >
                  <FormField label="Cancellation reason">
                    {(props) => (
                      <Textarea
                        {...props}
                        name="reason"
                        required
                        rows={3}
                        maxLength={MAX_BOOKING_REASON_LENGTH}
                        disabled={pending}
                      />
                    )}
                  </FormField>
                  {feedback("days")}
                  <div className="inquiry-workflow-actions">
                    <Button type="submit" variant="danger" pending={pending}>
                      Cancel whole booking
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={pending}
                      onClick={() => openDayCommand(undefined)}
                    >
                      Back to planning
                    </Button>
                  </div>
                </form>
              </>
            ) : (
              day &&
              (() => {
                const title = {
                  remove: "Remove day",
                  postpone: "Postpone day",
                  cancel: "Cancel day",
                }[dayCommand.kind];
                const kind = {
                  remove: "remove_day",
                  postpone: "postpone_day",
                  cancel: "cancel_day",
                }[dayCommand.kind] as
                  "remove_day" | "postpone_day" | "cancel_day";

                return (
                  <>
                    <h2>{title}</h2>
                    <p>{bookingDate(day.date)}</p>
                    <p>
                      {dayCommand.kind === "remove"
                        ? "This removes the day and its checks from the plan."
                        : dayCommand.kind === "postpone"
                          ? "This takes the day off the active schedule until a replacement is set."
                          : "This cancels only this day. The other days stay as scheduled."}
                    </p>
                    {feedback("days")}
                    <div className="inquiry-workflow-actions">
                      <Button
                        variant={
                          dayCommand.kind === "postpone" ? "primary" : "danger"
                        }
                        pending={pending}
                        onClick={() =>
                          void save("days", { kind, dayId: day.id })
                        }
                      >
                        {title}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={pending}
                        onClick={() => openDayCommand(undefined)}
                      >
                        Back to planning
                      </Button>
                    </div>
                  </>
                );
              })()
            )}
          </section>
        )}
    </section>
  );

  return children({
    overview: (
      <>
        {feedback()}
        <InquiryOverviewWorkflow
          state={state}
          eventType={eventType}
          pending={pending}
          feedback={feedback}
          save={save}
          moreHistory={moreHistory}
        />
      </>
    ),
    planning:
      !state.planningAvailable && state.terminalState !== "confirmed" ? (
        <section className="inquiry-workflow" aria-label="Event planning">
          <h2>{noInquiryPlanning}</h2>
          <p>
            Select a package, venue or service to start planning and quoting.
          </p>
        </section>
      ) : (
        planningContent
      ),
    planningAvailable: state.planningAvailable,
    saving: busy || planningSaving,
  });
}
