import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  Select,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryWorkflow,
  type InquiryCheck,
  type InquiryWorkflowAction,
  type InquiryAgreedScope,
} from "@event-management/contracts/inquiry-workflow";
import { MAX_BOOKING_REASON_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { InquiryDayEditor } from "./InquiryDayEditor";
import { InquiryConsultations } from "./InquiryConsultations";
import {
  getInquiryWorkflow,
  updateInquiryWorkflow,
} from "../../../../lib/data/booking-requests/inquiry-workflow";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import {
  EventChecks,
  CheckReview,
  formatWorkflowValue,
  planningCheck,
  type CheckTarget,
  type DayCommand,
} from "./InquiryPlanning";
import "../../../../styles/workspaces/organizer/inquiry-workflow.css";

type WorkflowSection =
  | "check"
  | "days"
  | "agreement"
  | "follow-up"
  | `consultation:${string}`
  | "close"
  | "history";

const scopeFields = [
  ["guestCount", "Guest count", "number"],
  ["commitments", "Commitments", "text"],
  ["packageName", "Package", "text"],
  ["budget", "Budget", "text"],
] as const;

const value = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();

const optional = (data: FormData, name: string) => value(data, name) || null;

export default function InquiryWorkflowPanel(props: {
  organizerId: string;
  inquiryId: string;
  contactName?: string;
  datePreference?: string | null;
  dateFlexible?: boolean;
  onChange: () => void;
}) {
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
  contactName,
  datePreference,
  dateFlexible,
  onChange,
}: {
  organizerId: string;
  inquiryId: string;
  contactName?: string;
  datePreference?: string | null;
  dateFlexible?: boolean;
  onChange: () => void;
}) {
  const [activeCheck, setActiveCheck] = useState<CheckTarget>();
  const [dayCommand, setDayCommand] = useState<DayCommand>();
  const planning = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = planning.current;

    if (!panel) return;

    if (panel.parentElement) panel.parentElement.scrollTop = 0;

    panel.focus({ preventScroll: true });
  }, [activeCheck, dayCommand]);
  const [state, setState] = useState<InquiryWorkflow>();
  const [error, setError] = useState("");
  const [errorSection, setErrorSection] = useState<WorkflowSection>();
  const [busy, setBusy] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const { notify, notifyError } = useNotifications();

  useEffect(() => {
    const ticket = ++generation.current;
    setState(undefined);
    setError("");
    setErrorSection(undefined);
    setBusy(false);
    setHistoryBusy(false);
    locked.current = false;
    retry.current = null;
    getInquiryWorkflow(organizerId, inquiryId)
      .then((next) => {
        if (generation.current === ticket) setState(next);
      })
      .catch((cause) => {
        if (generation.current === ticket)
          setError(notifyError(cause, "Unable to load inquiry workflow."));
      });

    return () => {
      generation.current++;
    };
  }, [organizerId, inquiryId]);

  async function reload() {
    if (locked.current || historyBusy) return;

    const ticket = generation.current;
    locked.current = true;
    setBusy(true);
    setError("");
    setErrorSection(undefined);

    try {
      const next = await getInquiryWorkflow(organizerId, inquiryId);

      if (generation.current === ticket) {
        setState(next);
        setDayCommand(undefined);
        setActiveCheck(undefined);
      }
    } catch (cause) {
      if (generation.current === ticket)
        setError(notifyError(cause, "Unable to load inquiry workflow."));
    } finally {
      if (generation.current === ticket) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  async function save(section: WorkflowSection, action: InquiryWorkflowAction) {
    if (!state || locked.current || historyBusy) return;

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

      return;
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

      if (action.kind === "record_check") setActiveCheck(undefined);

      if (dayWrite) setDayCommand(undefined);

      notify("Workflow saved.", "success");
      onChange();

      return true;
    } catch (cause) {
      if (ticket === generation.current)
        setError(
          notifyError(cause, "Unable to save. Your entries are still here."),
        );
    } finally {
      if (ticket === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  function submit(
    event: SubmitEvent<HTMLFormElement>,
    section: WorkflowSection,
    makeAction: (data: FormData) => InquiryWorkflowAction,
  ) {
    event.preventDefault();
    void save(section, makeAction(new FormData(event.currentTarget)));
  }
  async function moreHistory() {
    if (
      !state ||
      state.historyNextCursor === null ||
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

  if (!state)
    return (
      <section className="inquiry-record-section">
        <h2>Event planning</h2>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button
              variant="secondary"
              pending={busy}
              onClick={() => void reload()}
            >
              Reload workflow
            </Button>
          </>
        ) : (
          <p role="status">Loading workflow…</p>
        )}
      </section>
    );

  const active = activeCheck && planningCheck(state, activeCheck);
  const readOnly = !!state.terminalState;
  const canEditDays = state.canManageDays && !readOnly;
  const canManageConfirmed =
    state.canManageDays && state.terminalState === "confirmed";

  const day =
    dayCommand && "dayId" in dayCommand
      ? state.days.find(({ id }) => id === dayCommand.dayId)
      : undefined;

  const pending = busy || historyBusy;

  const checkedDate = (at: string) =>
    formatEnPhDateTime(new Date(at), state.timeZone);

  const feedback = (section?: WorkflowSection) =>
    error && errorSection === section ? (
      <div className="inquiry-workflow-error">
        <p role="alert">{error}</p>
        <Button
          variant="secondary"
          size="small"
          pending={pending}
          onClick={() => void reload()}
        >
          Reload workflow
        </Button>
      </div>
    ) : null;

  function openDayCommand(command: DayCommand | undefined) {
    setDayCommand(command);

    if (errorSection === "days") setError("");
  }

  return (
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
      {active ? (
        <CheckReview
          check={active}
          state={state}
          pending={pending}
          readOnly={!canEditDays}
          onBack={() => {
            setActiveCheck(undefined);

            if (errorSection === "check") setError("");
          }}
          onSubmit={(event) =>
            submit(event, "check", (data) => ({
              kind: "record_check",
              dayId: active.dayId,
              group: active.group,
              ...(active.group === "budget" && {
                expectedBudgetRevision: state.budgetRevision,
              }),
              status: value(data, "status") as InquiryCheck["status"],
              note: optional(data, "note"),
            }))
          }
        >
          {feedback("check")}
        </CheckReview>
      ) : dayCommand &&
        (day ||
          dayCommand.kind === "add" ||
          dayCommand.kind === "cancel-booking") ? (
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
                This cancels all scheduled and postponed days. The customer will
                see the reason.
              </p>
              <form
                className="planning-day-editor"
                onSubmit={(event) => {
                  event.preventDefault();
                  const action = {
                    kind: "cancel_booking",
                    reason: value(new FormData(event.currentTarget), "reason"),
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
                      onClick={() => void save("days", { kind, dayId: day.id })}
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
      ) : (
        <EventChecks
          state={state}
          contactName={contactName}
          datePreference={datePreference}
          dateFlexible={dateFlexible}
          pending={pending}
          canEditDays={canEditDays}
          canManageConfirmed={canManageConfirmed}
          onReview={setActiveCheck}
          onDayCommand={openDayCommand}
          onChangeDates={(datesAreAlternatives) =>
            void save("days", {
              kind: "set_date_options",
              datesAreAlternatives,
            })
          }
          feedback={feedback("days")}
        />
      )}
      <details
        hidden={!!active || !!dayCommand}
        className="planning-more inquiry-workflow-group"
      >
        <summary>
          <Icon name="more" size={20} />
          More options
          <Icon name="chevron" size={16} />
        </summary>
        <details>
          <summary>
            Agreed details
            <Icon name="chevron" size={16} />
          </summary>
          <div className="inquiry-workflow-body">
            {readOnly ? (
              <dl className="inquiry-fields">
                {scopeFields.map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {state.agreedDetails[key] === null
                        ? "Cleared"
                        : formatWorkflowValue(
                            label,
                            state.resolvedDetails[key],
                          )}
                      {state.agreedDetails[key] === undefined &&
                        state.submittedScope[key] != null &&
                        " (original request)"}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <>
                <p className="inquiry-secondary">
                  Blank fields keep their current value. Select Clear to remove
                  a detail. The customer sees these changes in Messages.
                </p>
                <form
                  className="inquiry-agreement-form"
                  onSubmit={(e) =>
                    submit(e, "agreement", (d) => {
                      const scope: InquiryAgreedScope = {};

                      for (const [key] of scopeFields) {
                        const raw = value(d, key);

                        if (d.has(`clear-${key}`))
                          Object.assign(scope, { [key]: null });
                        else if (raw) {
                          const updated =
                            key === "guestCount" ? Number(raw) : raw;

                          if (updated !== state.agreedDetails[key])
                            Object.assign(scope, { [key]: updated });
                        }
                      }

                      return { kind: "record_agreement", scope };
                    })
                  }
                >
                  {scopeFields.map(([key, label, type]) => {
                    const submitted = state.submittedScope[key];
                    const agreed = state.agreedDetails[key];

                    return (
                      <div key={`${key}:${agreed}`}>
                        <label>
                          {label}{" "}
                          <Input
                            name={key}
                            type={type}
                            min={type === "number" ? 1 : undefined}
                            max={
                              type === "number" ? limits.guestCount : undefined
                            }
                            maxLength={
                              type === "text" ? limits[key] : undefined
                            }
                            defaultValue={agreed ?? ""}
                          />
                        </label>
                        {submitted != null && (
                          <small>
                            Original request ·{" "}
                            {formatWorkflowValue(label, submitted)}
                          </small>
                        )}
                        {agreed === null ? (
                          <small>Cleared</small>
                        ) : (
                          <label className="inquiry-workflow-clear">
                            <Input
                              variant="plain"
                              type="checkbox"
                              name={`clear-${key}`}
                              aria-label={`Clear ${label.toLowerCase()}`}
                            />
                            Clear
                          </label>
                        )}
                      </div>
                    );
                  })}
                  <Button type="submit" pending={pending}>
                    Save agreed details
                  </Button>
                </form>
              </>
            )}
            {feedback("agreement")}
          </div>
        </details>
        <details>
          <summary>
            Follow-up
            <Icon name="chevron" size={16} />
          </summary>
          <div className="inquiry-workflow-body">
            {readOnly ? (
              state.followUp ? (
                <dl className="inquiry-fields">
                  <div>
                    <dt>Next action</dt>
                    <dd>{state.followUp.action}</dd>
                  </div>
                  <div>
                    <dt>Due date</dt>
                    <dd>
                      {state.followUp.dueOn
                        ? `${state.followUp.dueOn} (${state.followUp.timeZone})`
                        : "Not set"}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="inquiry-secondary">No follow-up scheduled.</p>
              )
            ) : (
              <form
                key={JSON.stringify(state.followUp)}
                onSubmit={(e) =>
                  submit(e, "follow-up", (d) => ({
                    kind: "set_follow_up",
                    action: value(d, "action"),
                    dueOn: value(d, "dueOn"),
                  }))
                }
              >
                <label>
                  Next action{" "}
                  <Input
                    id="inquiry-next-action"
                    name="action"
                    required
                    maxLength={limits.nextAction}
                    defaultValue={state.followUp?.action ?? ""}
                  />
                </label>
                <label>
                  Due date ({state.timeZone}){" "}
                  <Input
                    name="dueOn"
                    type="date"
                    required
                    defaultValue={state.followUp?.dueOn ?? ""}
                  />
                </label>
                <div className="inquiry-workflow-actions">
                  <Button type="submit" pending={pending}>
                    Save follow-up
                  </Button>
                  {state.followUp && (
                    <Button
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        void save("follow-up", { kind: "complete_follow_up" })
                      }
                    >
                      Complete follow-up
                    </Button>
                  )}
                </div>
              </form>
            )}
            {feedback("follow-up")}
          </div>
        </details>
        <InquiryConsultations
          state={state}
          pending={pending}
          save={(action) =>
            save(
              `consultation:${"consultationId" in action ? action.consultationId : "new"}`,
              action,
            )
          }
          feedback={(id) => feedback(`consultation:${id ?? "new"}`)}
        />
        {!readOnly && (
          <details>
            <summary>
              Close inquiry
              <Icon name="chevron" size={16} />
            </summary>
            <div className="inquiry-workflow-body">
              <form
                onSubmit={(e) =>
                  submit(e, "close", (d) => ({
                    kind: "close",
                    reason: value(d, "reason") as
                      | "date_unavailable"
                      | "client_declined"
                      | "no_response"
                      | "other",
                    note: optional(d, "note"),
                    publicExplanation: optional(d, "publicExplanation"),
                  }))
                }
              >
                <label>
                  Reason{" "}
                  <Select id="inquiry-close-reason" name="reason">
                    <option value="date_unavailable">Date unavailable</option>
                    <option value="client_declined">Client declined</option>
                    <option value="no_response">No response</option>
                    <option value="other">Other</option>
                  </Select>
                </label>
                <label>
                  Private note (required for Other){" "}
                  <Textarea name="note" maxLength={limits.staffNote} />
                </label>
                <label>
                  Customer explanation (optional){" "}
                  <Textarea
                    name="publicExplanation"
                    maxLength={limits.publicExplanation}
                  />
                </label>
                <Button type="submit" variant="danger" pending={pending}>
                  Close inquiry
                </Button>
              </form>
              {feedback("close")}
            </div>
          </details>
        )}
        <details>
          <summary>
            Private history
            <Icon name="chevron" size={16} />
          </summary>
          <div className="inquiry-workflow-body">
            {state.history.length === 0 ? (
              <p className="inquiry-secondary">No history yet.</p>
            ) : (
              <ol className="inquiry-workflow-history" role="list">
                {state.history.map((item) => (
                  <li key={item.id}>
                    <strong>{item.summary}</strong>
                    <time className="inquiry-secondary" dateTime={item.at}>
                      {checkedDate(item.at)}
                    </time>
                    {item.note && <p>{item.note}</p>}
                    {item.scope.length > 0 && (
                      <dl className="inquiry-fields">
                        {item.scope.map((entry, i) => (
                          <div key={i}>
                            <dt>{entry.label}</dt>
                            <dd>
                              {formatWorkflowValue(entry.label, entry.value)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {state.historyNextCursor !== null && (
              <Button disabled={pending} onClick={() => void moreHistory()}>
                Load older history
              </Button>
            )}
            {feedback("history")}
          </div>
        </details>
      </details>
    </section>
  );
}
