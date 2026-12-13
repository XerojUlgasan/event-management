import { useState, useEffect, useRef } from "react";
import type {
  ConfirmationRule,
  ConfirmationState,
  ConfirmInquiryInput,
} from "@event-management/contracts/inquiry-confirmation";
import {
  ActionLink,
  Button,
  FormField,
  Icon,
  Input,
  Panel,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  getInquiryConfirmation,
  saveConfirmationRule,
  confirmInquiry,
} from "../../../../lib/data/booking-requests/inquiry-confirmation";
import { ApiError } from "../../../../lib/http/request";
import { formatPesosFromMinor } from "../../../../lib/utils/formatting/money";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { QuotationEventScope } from "../../../quotations/QuotationEventScope";
import "../../../../styles/workspaces/organizer/inquiry-confirmation.css";

type Scope = {
  organizerId: string;
  inquiryId: string;
  accepted: boolean;
  preparationHref?: string;
  onOpenPlanning?: () => void;
  onChange: () => void;
};

export default function InquiryConfirmationPanel(props: Scope) {
  return <Confirmation key={props.organizerId + props.inquiryId} {...props} />;
}

function Confirmation({
  organizerId,
  inquiryId,
  accepted,
  preparationHref,
  onOpenPlanning,
  onChange,
}: Scope) {
  const [data, setData] = useState<ConfirmationState>();
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [evidence, setEvidence] = useState("");
  const [tasks, setTasks] = useState<
    (ConfirmInquiryInput["tasks"][number] & { key: string })[]
  >([]);

  useEffect(() => {
    let current = true;
    getInquiryConfirmation(organizerId, inquiryId).then(
      (result) => {
        if (current) {
          setData(result);
          setError("");
        }
      },
      (cause) => {
        if (!current) return;

        if (cause instanceof ApiError && cause.status === 403)
          setForbidden(true);
        else
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load booking confirmation.",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [organizerId, inquiryId, refresh]);

  async function save(action: () => Promise<ConfirmationState>) {
    if (flight.current) return;

    flight.current = true;
    setBusy(true);
    setError("");

    try {
      setData(await action());
      setEditing(false);
      setConfirming(false);
      onChange();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to save your changes.",
      );
      // Keep the form and evidence in place for a retry.
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  if (forbidden) return null;

  const quote = data?.brief?.quotation ?? data?.currentQuote;
  const showConfirmationForm =
    confirming && data?.canConfirm && quote && data.ruleRevision;
  const showRuleForm = data?.canManageRule && editing;

  const feedback = error && (
    <div className="inquiry-drawer-error">
      <p role="alert">{error}</p>
      <Button
        variant="light"
        disabled={busy}
        onClick={() => setRefresh((x) => x + 1)}
      >
        Refresh
      </Button>
    </div>
  );

  return (
    <Panel
      as="section"
      className="inquiry-record-section inquiry-confirmation inquiry-drawer-section"
      aria-label="Booking confirmation"
    >
      <h2>{data?.brief ? "Event handoff" : "Booking confirmation"}</h2>
      {preparationHref && data && (data.brief || accepted) && (
        <ActionLink href={preparationHref} variant="solid">
          Open preparation
        </ActionLink>
      )}
      {!showConfirmationForm && !showRuleForm && feedback}
      {!data && !error && <p role="status">Loading confirmation…</p>}
      {data?.brief && onOpenPlanning && (
        <Button variant="secondary" onClick={onOpenPlanning}>
          View current event days
        </Button>
      )}
      {data?.brief && quote ? (
        <>
          <dl className="quotation-event-scope">
            <div>
              <dt>Agreed quotation · Version {quote.version}</dt>
              <dd>{formatPesosFromMinor(quote.totalMinor)}</dd>
            </div>
          </dl>
          {quote.scope && <QuotationEventScope scope={quote.scope} />}
          <details>
            <summary>
              Agreed charges
              <Icon name="chevron" size={16} />
            </summary>
            <dl className="quotation-event-scope">
              <div>
                <dt>Package base</dt>
                <dd>{formatPesosFromMinor(quote.baseMinor)}</dd>
              </div>
              {quote.items.map((line, i) => (
                <div key={i}>
                  <dt>{line.description}</dt>
                  <dd>
                    {line.amountMinor == null
                      ? "Pending"
                      : formatPesosFromMinor(
                          line.direction === "deduct"
                            ? -line.amountMinor
                            : line.amountMinor,
                        )}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
          <dl className="quotation-event-scope">
            <div>
              <dt>Recorded confirmation evidence (private)</dt>
              <dd>{data.brief.evidence}</dd>
            </div>
          </dl>
          <div className="inquiry-delivery-tasks">
            <h3>Delivery tasks</h3>
            {data.brief.tasks.length ? (
              <ul>
                {data.brief.tasks.map((task, i) => (
                  <li key={i}>
                    {task.action}
                    {task.dueOn && <> · {bookingDate(task.dueOn)}</>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No outstanding tasks recorded.</p>
            )}
          </div>
        </>
      ) : (
        data && (
          <>
            {!data.rule ? (
              <p>
                The business owner must define the confirmation rule before a
                booking can be confirmed.
              </p>
            ) : !data.blockers?.length && !quote ? (
              <p>Send an itemized quotation to enable confirmation.</p>
            ) : !data.blockers?.length && quote && !quote.scope ? (
              <p>
                Send a revised quotation to capture the event details for
                handoff.
              </p>
            ) : null}
            {data.rule && (
              <dl className="quotation-event-scope">
                {quote?.scope && (
                  <div>
                    <dt>Current quotation · Version {quote.version}</dt>
                    <dd>{formatPesosFromMinor(quote.totalMinor)}</dd>
                  </div>
                )}
                <div>
                  <dt>Required evidence</dt>
                  <dd>{data.rule.evidencePrompt}</dd>
                </div>
              </dl>
            )}
            {data.rule?.authority === "owner" && !data.canManageRule && (
              <p>Only the business owner can confirm this booking.</p>
            )}
            {!!data.blockers?.length && (
              <ConfirmationBlockers
                blockers={data.blockers}
                onOpenPlanning={onOpenPlanning}
              />
            )}
            {data.canConfirm && !confirming && (
              <Button onClick={() => setConfirming(true)}>
                Review booking confirmation
              </Button>
            )}
            {confirming && data.canConfirm && quote && data.ruleRevision && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();

                  if (!data.ruleRevision) return;

                  const input = {
                    quotationId: quote.id,
                    ruleRevision: data.ruleRevision,
                    evidence: evidence.trim(),
                    tasks: tasks.map(({ action, dueOn }) => ({
                      action: action.trim(),
                      dueOn,
                    })),
                  };

                  void save(() =>
                    confirmInquiry(organizerId, inquiryId, input),
                  );
                }}
              >
                {quote.scope && <QuotationEventScope scope={quote.scope} />}
                <FormField label="Evidence for this booking (private)">
                  {(props) => (
                    <Textarea
                      {...props}
                      required
                      rows={2}
                      value={evidence}
                      maxLength={2000}
                      onChange={(e) => setEvidence(e.target.value)}
                    />
                  )}
                </FormField>
                <fieldset>
                  <legend>Open delivery tasks</legend>
                  {tasks.map((task) => (
                    <div key={task.key} className="inquiry-task">
                      <FormField label="Next action">
                        {(props) => (
                          <Input
                            {...props}
                            required
                            maxLength={500}
                            value={task.action}
                            onChange={(e) =>
                              setTasks((list) =>
                                list.map((row) =>
                                  row.key === task.key
                                    ? { ...row, action: e.target.value }
                                    : row,
                                ),
                              )
                            }
                          />
                        )}
                      </FormField>
                      <FormField label="Due date (optional)">
                        {(props) => (
                          <Input
                            {...props}
                            type="date"
                            value={task.dueOn ?? ""}
                            onChange={(e) =>
                              setTasks((list) =>
                                list.map((row) =>
                                  row.key === task.key
                                    ? { ...row, dueOn: e.target.value || null }
                                    : row,
                                ),
                              )
                            }
                          />
                        )}
                      </FormField>
                      <Button
                        type="button"
                        variant="light"
                        onClick={() =>
                          setTasks((list) =>
                            list.filter((row) => row.key !== task.key),
                          )
                        }
                      >
                        Remove task
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="light"
                    disabled={tasks.length >= 30}
                    onClick={() =>
                      setTasks((list) => [
                        ...list,
                        { key: crypto.randomUUID(), action: "", dueOn: null },
                      ])
                    }
                  >
                    Add task
                  </Button>
                </fieldset>
                <p>
                  Confirming posts the booking in the customer’s conversation
                  and creates the event brief. Any open follow-up becomes a
                  delivery task.
                </p>
                {feedback}
                <div className="quotation-actions">
                  <Button
                    type="submit"
                    disabled={!evidence.trim()}
                    pending={busy}
                  >
                    Confirm booking
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
            {data.canManageRule && !confirming && !editing && (
              <Button variant="light" onClick={() => setEditing(true)}>
                {data.rule
                  ? "Edit business confirmation rule"
                  : "Set business confirmation rule"}
              </Button>
            )}
            {data.canManageRule && editing && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  const rule: ConfirmationRule = {
                    authority:
                      fields.get("authority") === "owner_or_admin"
                        ? "owner_or_admin"
                        : "owner",
                    evidencePrompt: String(fields.get("prompt") ?? "").trim(),
                  };
                  void save(() =>
                    saveConfirmationRule(organizerId, inquiryId, {
                      expectedRevision: data.ruleRevision,
                      rule,
                    }),
                  );
                }}
              >
                <p>This rule applies to all inquiries for your business.</p>
                <FormField label="Who may confirm">
                  {(props) => (
                    <Select
                      {...props}
                      name="authority"
                      defaultValue={data.rule?.authority ?? "owner"}
                    >
                      <option value="owner">Business owner</option>
                      <option value="owner_or_admin">
                        Owner or organizer admin
                      </option>
                    </Select>
                  )}
                </FormField>
                <FormField label="Evidence your business requires">
                  {(props) => (
                    <Input
                      {...props}
                      name="prompt"
                      required
                      maxLength={500}
                      defaultValue={data.rule?.evidencePrompt ?? ""}
                    />
                  )}
                </FormField>
                {feedback}
                <div className="quotation-actions">
                  <Button type="submit" pending={busy}>
                    Save rule
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </Button>
                  {data.rule && (
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        void save(() =>
                          saveConfirmationRule(organizerId, inquiryId, {
                            expectedRevision: data.ruleRevision,
                            rule: null,
                          }),
                        )
                      }
                    >
                      Disable confirmation
                    </Button>
                  )}
                </div>
              </form>
            )}
          </>
        )
      )}
    </Panel>
  );
}

function ConfirmationBlockers({
  blockers,
  onOpenPlanning,
}: {
  blockers: string[];
  onOpenPlanning?: () => void;
}) {
  const booking: string[] = [];
  const days = new Map<string, string[]>();

  for (const blocker of blockers) {
    const day = /^(\d{4}-\d{2}-\d{2}):\s*(.+)$/.exec(blocker);

    if (day) {
      const [, date, message] = day;
      const items = days.get(date) ?? [];
      items.push(message[0].toUpperCase() + message.slice(1));
      days.set(date, items);
    } else {
      booking.push(blocker);
    }
  }

  return (
    <section
      className="inquiry-confirmation-blockers"
      aria-label="Resolve before confirming"
    >
      <h3>Resolve before confirming</h3>
      {days.size > 0 && (
        <ul className="confirmation-blocker-days">
          {[...days]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, items]) => (
              <li key={date}>
                <strong>
                  <time dateTime={date}>{bookingDate(date)}</time>
                </strong>
                <ul>
                  {items.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </li>
            ))}
        </ul>
      )}
      {booking.length > 0 && (
        <div>
          <strong>Booking</strong>
          <ul>
            {booking.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {onOpenPlanning && (
        <Button variant="secondary" size="small" onClick={onOpenPlanning}>
          Open Planning
        </Button>
      )}
    </section>
  );
}
