import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  Icon,
  Input,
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
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import "../../../../styles/workspaces/organizer/inquiry-workflow.css";

const labels = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services_and_budget: "Services and budget",
} as const;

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
  const [state, setState] = useState<InquiryWorkflow>();
  const [error, setError] = useState("");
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

  async function save(action: InquiryWorkflowAction) {
    if (!state || locked.current || historyBusy || state.terminalState) return;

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
    makeAction: (data: FormData) => InquiryWorkflowAction,
  ) {
    event.preventDefault();
    void save(makeAction(new FormData(event.currentTarget)));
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

  return (
    <section
      className="inquiry-record-section inquiry-workflow"
      aria-label="Event planning"
    >
      {error && (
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
      )}
      {readOnly && (
        <p>
          This inquiry is {state.terminalState}. Workflow edits are unavailable.
        </p>
      )}
      <h3>Availability checks</h3>
      {state.checks.map((check) => (
        <details
          key={check.group}
          open={
            openDateCheck && check.group === "date_and_crew" ? true : undefined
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
          <p>
            {check.checkedAt
              ? `Checked ${checkedDate(check.checkedAt)}`
              : "Not checked yet"}
          </p>
          <p className="inquiry-secondary">
            {check.stale
              ? "Previous check details"
              : check.checkedAt
                ? "Details checked"
                : "Details to check"}
          </p>
          <ul>
            {check.scope.map((item, i) => (
              <li key={i}>
                {item.label}: {item.value}
              </li>
            ))}
          </ul>
          {readOnly ? (
            <p>{check.note}</p>
          ) : (
            <form
              onSubmit={(e) =>
                submit(e, (d) => ({
                  kind: "record_check",
                  group: check.group,
                  status: value(d, "status") as "unchecked" | "works" | "issue",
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
        </details>
      ))}
      <h3>Coordination</h3>
      <details>
        <summary>
          Agreed details
          <Icon name="chevron" size={16} />
        </summary>
        <p>
          Updates to agreed details appear in the customer’s conversation. Event
          times use {state.timeZone}.
        </p>
        {readOnly ? (
          <dl>
            {scopeFields.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  {String(
                    (state.agreedScope && Object.hasOwn(state.agreedScope, key)
                      ? state.agreedScope[key]
                      : state.submittedScope[key]) ?? "Not provided",
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <form
            onSubmit={(e) =>
              submit(e, (d) => {
                const scope: InquiryAgreedScope = {};

                for (const [key] of scopeFields) {
                  const raw = value(d, key);

                  if (d.has(`clear-${key}`))
                    Object.assign(scope, { [key]: null });
                  else if (raw) {
                    const updated = key === "guestCount" ? Number(raw) : raw;

                    if (updated !== state.agreedScope?.[key])
                      Object.assign(scope, { [key]: updated });
                  }
                }

                return { kind: "record_agreement", scope };
              })
            }
          >
            {scopeFields.map(([key, label, type]) => (
              <div key={key}>
                <label>
                  {label}{" "}
                  <Input
                    name={key}
                    type={type}
                    min={type === "number" ? 1 : undefined}
                    max={type === "number" ? limits.guestCount : undefined}
                    maxLength={
                      type === "text"
                        ? limits[key as keyof typeof limits]
                        : undefined
                    }
                    defaultValue={state.agreedScope?.[key] ?? ""}
                  />
                </label>
                <small>
                  Submitted:{" "}
                  {String(state.submittedScope[key] ?? "Not provided")}
                </small>
                {(state.agreedScope && Object.hasOwn(state.agreedScope, key)
                  ? state.agreedScope[key]
                  : state.submittedScope[key]) != null && (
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
            ))}
            <Button type="submit" pending={pending}>
              Save agreed details
            </Button>
          </form>
        )}
      </details>
      <details>
        <summary>
          Follow-up
          {state.followUp
            ? `: ${state.followUp.action} · ${state.followUp.dueOn ?? "Unscheduled"}`
            : ""}
          <Icon name="chevron" size={16} />
        </summary>
        {state.followUp && (
          <p>
            {state.followUp.dueOn
              ? `Due ${state.followUp.dueOn} (${state.followUp.timeZone})`
              : "Due date not set"}
          </p>
        )}
        {!readOnly && (
          <>
            <form
              onSubmit={(e) =>
                submit(e, (d) => ({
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
              <Button type="submit" pending={pending}>
                Save follow-up
              </Button>
            </form>
            {state.followUp && (
              <Button
                disabled={pending}
                onClick={() => void save({ kind: "complete_follow_up" })}
              >
                Complete follow-up
              </Button>
            )}
          </>
        )}
      </details>
      <details>
        <summary>
          Consultation
          <Icon name="chevron" size={16} />
        </summary>
        {state.consultation ? (
          <p>
            {state.consultation.kind} · {state.consultation.date}{" "}
            {state.consultation.time} ({state.consultation.timeZone}) ·{" "}
            {state.consultation.location} · {state.consultation.status}
          </p>
        ) : (
          <p>No consultation scheduled.</p>
        )}
        {!readOnly && (
          <>
            <form
              onSubmit={(e) =>
                submit(e, (d) => ({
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
              <Button type="submit" pending={pending}>
                {state.consultation?.status === "scheduled"
                  ? "Post updated time"
                  : "Post consultation"}
              </Button>
            </form>
            {state.consultation?.status === "scheduled" && (
              <>
                <Button
                  disabled={pending}
                  onClick={() => void save({ kind: "cancel_consultation" })}
                >
                  Cancel consultation
                </Button>
                <form
                  onSubmit={(e) =>
                    submit(e, (d) => ({
                      kind: "record_consultation_outcome",
                      decisions: value(d, "decisions"),
                      nextAction: value(d, "nextAction"),
                      dueOn: optional(d, "dueOn"),
                    }))
                  }
                >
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
              </>
            )}
          </>
        )}
      </details>
      <h3>Record management</h3>
      {!readOnly && (
        <details>
          <summary>
            Close inquiry
            <Icon name="chevron" size={16} />
          </summary>
          <form
            onSubmit={(e) =>
              submit(e, (d) => ({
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
        </details>
      )}
      <details>
        <summary>
          Private history
          <Icon name="chevron" size={16} />
        </summary>
        {state.history.length === 0 ? (
          <p>No history yet.</p>
        ) : (
          <ol>
            {state.history.map((item) => (
              <li key={item.id}>
                <p>
                  <time dateTime={item.at}>{checkedDate(item.at)}</time> ·{" "}
                  {item.summary}
                </p>
                {item.note && <p>{item.note}</p>}
                <ul>
                  {item.scope.map((entry, i) => (
                    <li key={i}>
                      {entry.label}: {entry.value}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
        {state.historyNextCursor !== null && (
          <Button disabled={pending} onClick={() => void moreHistory()}>
            Load older history
          </Button>
        )}
      </details>
    </section>
  );
}
