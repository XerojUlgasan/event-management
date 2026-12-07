import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  Icon,
  Input,
  Panel,
  Select,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type InquiryAgreedScope,
} from "@event-management/contracts/inquiry-workflow";
import {
  getInquiryWorkflow,
  updateInquiryWorkflow,
} from "../../../../lib/data/booking-requests/inquiry-workflow";
import {
  formatClockTime,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import { formatBudget } from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiry-workflow.css";

const labels = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services_and_budget: "Services and budget",
} as const;

type WorkflowSection =
  | keyof typeof labels
  | "agreement"
  | "follow-up"
  | "consultation"
  | "close"
  | "history";

const scopeFields = [
  ["eventDate", "Event date", "date"],
  ["startTime", "Start time", "time"],
  ["endTime", "End time", "time"],
  ["venue", "Venue", "text"],
  ["guestCount", "Guest count", "number"],
  ["setupWindow", "Setup window", "text"],
  ["commitments", "Commitments", "text"],
  ["packageName", "Package", "text"],
  ["services", "Services", "text"],
  ["budget", "Budget", "text"],
] as const;

function formatWorkflowValue(
  label: string,
  value: string | number | null | undefined,
) {
  const text = String(value ?? "Not provided");

  switch (label) {
    case "Budget":
      return formatBudget(text);
    case "Start time":
    case "End time":
      return formatClockTime(text);
    case "Time":
      return text.replace(/^\d{2}:\d{2}(?=\s|$)/, formatClockTime);
    case "Date":
      return text.replace(
        /\((\d{2}:\d{2})–(\d{2}:\d{2})\)/g,
        (_, start, end) =>
          `(${formatClockTime(start)}–${formatClockTime(end)})`,
      );
    default:
      return text;
  }
}

const value = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();

const optional = (data: FormData, name: string) => value(data, name) || null;

export default function InquiryWorkflowPanel(props: {
  organizerId: string;
  inquiryId: string;
  openDateCheck?: boolean;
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
  openDateCheck,
  onChange,
}: {
  organizerId: string;
  inquiryId: string;
  openDateCheck?: boolean;
  onChange: () => void;
}) {
  const sectionId = useId();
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

      if (generation.current === ticket) setState(next);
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
    if (!state || locked.current || historyBusy || state.terminalState) return;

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
      notify("Workflow saved.", "success");
      onChange();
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

  const readOnly = !!state.terminalState;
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

  return (
    <section
      className="inquiry-record-section inquiry-workflow"
      aria-label="Event planning"
    >
      {feedback()}
      {readOnly && (
        <p className="inquiry-workflow-read-only">
          {state.terminalState === "cancelled" ||
          state.terminalState === "declined"
            ? `Planning is read-only for ${state.terminalState} inquiries.`
            : "Planning is read-only."}
        </p>
      )}
      <Panel
        as="section"
        className="inquiry-drawer-section inquiry-workflow-group"
        aria-labelledby={`${sectionId}-checks`}
      >
        <h3 id={`${sectionId}-checks`}>Availability checks</h3>
        {state.checks.map((check) => (
          <details
            key={check.group}
            open={
              openDateCheck && check.group === "date_and_crew"
                ? true
                : undefined
            }
          >
            <summary>
              <span>{labels[check.group]}</span>
              <small>
                {check.status === "unchecked"
                  ? "Unchecked"
                  : check.status === "works"
                    ? "Works"
                    : "Issue"}
                {check.stale ? " · Review needed" : ""}
              </small>
              <Icon name="chevron" size={16} />
            </summary>
            <div className="inquiry-workflow-body">
              <div className="inquiry-check-context">
                {check.checkedAt && (
                  <p className="inquiry-secondary">
                    Checked {checkedDate(check.checkedAt)}
                  </p>
                )}
                {check.stale && <p>Previous check details</p>}
                <dl className="inquiry-fields">
                  {check.scope.map((item, i) => (
                    <div key={i}>
                      <dt>{item.label}</dt>
                      <dd>{formatWorkflowValue(item.label, item.value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              {readOnly ? (
                check.note && <p>{check.note}</p>
              ) : (
                <form
                  onSubmit={(e) =>
                    submit(e, check.group, (d) => ({
                      kind: "record_check",
                      group: check.group,
                      status: value(d, "status") as
                        "unchecked" | "works" | "issue",
                      note: optional(d, "note"),
                    }))
                  }
                >
                  <label>
                    Status{" "}
                    <Select name="status" defaultValue={check.status}>
                      <option value="unchecked">Unchecked</option>
                      <option value="works">Works</option>
                      <option value="issue">Issue</option>
                    </Select>
                  </label>
                  <label>
                    Private note{" "}
                    <Textarea
                      name="note"
                      maxLength={limits.staffNote}
                      defaultValue={check.note ?? ""}
                    />
                  </label>
                  <Button type="submit" pending={pending}>
                    Save check
                  </Button>
                </form>
              )}
              {feedback(check.group)}
            </div>
          </details>
        ))}
      </Panel>
      <Panel
        as="section"
        className="inquiry-drawer-section inquiry-workflow-group"
        aria-labelledby={`${sectionId}-coordination`}
      >
        <h3 id={`${sectionId}-coordination`}>Coordination</h3>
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
                      {formatWorkflowValue(
                        label,
                        state.agreedScope &&
                          Object.hasOwn(state.agreedScope, key)
                          ? state.agreedScope[key]
                          : state.submittedScope[key],
                      )}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt>Time zone</dt>
                  <dd>{state.timeZone}</dd>
                </div>
              </dl>
            ) : (
              <>
                <p className="inquiry-secondary">
                  Updates appear in the customer’s conversation. Times use{" "}
                  {state.timeZone}.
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

                          if (updated !== state.agreedScope?.[key])
                            Object.assign(scope, { [key]: updated });
                        }
                      }

                      return { kind: "record_agreement", scope };
                    })
                  }
                >
                  {scopeFields.map(([key, label, type]) => {
                    const submitted = state.submittedScope[key];
                    const current =
                      state.agreedScope && Object.hasOwn(state.agreedScope, key)
                        ? state.agreedScope[key]
                        : submitted;

                    return (
                      <div key={key}>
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
                              type === "text"
                                ? limits[key as keyof typeof limits]
                                : undefined
                            }
                            defaultValue={state.agreedScope?.[key] ?? ""}
                          />
                        </label>
                        {submitted != null && (
                          <small>
                            Submitted: {formatWorkflowValue(label, submitted)}
                          </small>
                        )}
                        {current != null && (
                          <label className="inquiry-workflow-clear">
                            <Input
                              variant="plain"
                              type="checkbox"
                              name={`clear-${key}`}
                            />
                            Mark as not provided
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
        <details>
          <summary>
            <span>Consultation</span>
            {state.consultation && (
              <small className="inquiry-consultation-status">
                {state.consultation.status}
              </small>
            )}
            <Icon name="chevron" size={16} />
          </summary>
          <div className="inquiry-workflow-body">
            {readOnly ? (
              state.consultation ? (
                <dl className="inquiry-fields">
                  <div>
                    <dt>Type</dt>
                    <dd>
                      {state.consultation.kind === "call"
                        ? "Video call"
                        : "Site visit"}
                    </dd>
                  </div>
                  <div>
                    <dt>Date</dt>
                    <dd>{state.consultation.date}</dd>
                  </div>
                  <div>
                    <dt>Time</dt>
                    <dd>
                      {formatClockTime(state.consultation.time)} (
                      {state.consultation.timeZone})
                    </dd>
                  </div>
                  <div>
                    <dt>Link or address</dt>
                    <dd>{state.consultation.location}</dd>
                  </div>
                </dl>
              ) : (
                <p className="inquiry-secondary">No consultation scheduled.</p>
              )
            ) : (
              <>
                <form
                  onSubmit={(e) =>
                    submit(e, "consultation", (d) => ({
                      kind: "schedule_consultation",
                      type: value(d, "type") as "call" | "visit",
                      date: value(d, "date"),
                      time: value(d, "time"),
                      location: value(d, "location"),
                    }))
                  }
                >
                  <label>
                    Type{" "}
                    <Select
                      name="type"
                      defaultValue={state.consultation?.kind ?? "call"}
                    >
                      <option value="call">Video call</option>
                      <option value="visit">Site visit</option>
                    </Select>
                  </label>
                  <label>
                    Date{" "}
                    <Input
                      name="date"
                      type="date"
                      required
                      defaultValue={state.consultation?.date ?? ""}
                    />
                  </label>
                  <label>
                    Time ({state.timeZone}){" "}
                    <Input
                      name="time"
                      type="time"
                      required
                      defaultValue={state.consultation?.time ?? ""}
                    />
                  </label>
                  <label>
                    HTTPS meeting link for a call, or address for a visit{" "}
                    <Input
                      name="location"
                      required
                      maxLength={limits.location}
                      defaultValue={state.consultation?.location ?? ""}
                    />
                  </label>
                  <div className="inquiry-workflow-actions">
                    <Button type="submit" pending={pending}>
                      {state.consultation?.status === "scheduled"
                        ? "Post updated time"
                        : "Post consultation"}
                    </Button>
                    {state.consultation?.status === "scheduled" && (
                      <Button
                        variant="danger"
                        disabled={pending}
                        onClick={() =>
                          void save("consultation", {
                            kind: "cancel_consultation",
                          })
                        }
                      >
                        Cancel consultation
                      </Button>
                    )}
                  </div>
                </form>
                {state.consultation?.status === "scheduled" && (
                  <form
                    className="inquiry-consultation-outcome"
                    onSubmit={(e) =>
                      submit(e, "consultation", (d) => ({
                        kind: "record_consultation_outcome",
                        decisions: value(d, "decisions"),
                        nextAction: value(d, "nextAction"),
                        dueOn: optional(d, "dueOn"),
                      }))
                    }
                  >
                    <h4>Outcome</h4>
                    <label>
                      Decisions{" "}
                      <Textarea
                        name="decisions"
                        required
                        maxLength={limits.decisions}
                      />
                    </label>
                    {state.followUp && (
                      <p>
                        This replaces the current next action,{" "}
                        {state.followUp.action}.
                      </p>
                    )}
                    <label>
                      Next action{" "}
                      <Input
                        name="nextAction"
                        required
                        maxLength={limits.nextAction}
                      />
                    </label>
                    <label>
                      Due date (optional) <Input name="dueOn" type="date" />
                    </label>
                    <Button type="submit" pending={pending}>
                      Record outcome
                    </Button>
                  </form>
                )}
              </>
            )}
            {feedback("consultation")}
          </div>
        </details>
      </Panel>
      <Panel
        as="section"
        className="inquiry-drawer-section inquiry-workflow-group"
        aria-labelledby={`${sectionId}-records`}
      >
        <h3 id={`${sectionId}-records`}>Record management</h3>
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
      </Panel>
    </section>
  );
}
