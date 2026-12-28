import {
  useId,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Select,
  Textarea,
} from "@event-management/ui";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import {
  InquiryDatePicker,
  shiftInquiryDate,
} from "../../../booking-requests/InquiryDatePicker";
import { InquiryConsultations } from "./InquiryConsultations";
import { formatWorkflowValue } from "../../../../lib/utils/booking-requests/workflow-display";
import type { WorkflowSection } from "./InquiryWorkflowPanel";
import { useBlockedLineId, useWriteAccess } from "../subscription/write-access";

type Editor = "follow-up" | "close";

const text = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();

function FollowUpFields({
  followUp,
  timeZone,
}: Pick<InquiryWorkflow, "followUp" | "timeZone">) {
  const [today] = useState(() => calendarDateInTimeZone(new Date(), timeZone));

  const [date, setDate] = useState(
    followUp?.dueOn ?? shiftInquiryDate(today, 1),
  );

  return (
    <>
      <FormField label="Next action">
        {(props) => (
          <Input
            {...props}
            name="action"
            required
            maxLength={limits.nextAction}
            defaultValue={followUp?.action}
          />
        )}
      </FormField>
      <InquiryDatePicker
        date={date}
        today={today}
        name="dueOn"
        label="Due date"
        onChange={setDate}
      />
    </>
  );
}

export function InquiryOverviewWorkflow({
  state,
  pending,
  feedback,
  save,
  moreHistory,
  record,
}: {
  /** Missing while the workflow loads or after it fails to load. */
  state?: InquiryWorkflow;
  eventType: string;
  pending: boolean;
  feedback: (section: WorkflowSection) => ReactNode;
  save: (
    section: WorkflowSection,
    action: InquiryWorkflowAction,
  ) => Promise<boolean | undefined>;
  moreHistory: () => Promise<void>;
  record?: ReactNode;
}) {
  const lineId = useBlockedLineId();
  const submitId = useId();
  const { manageBlocked } = useWriteAccess();
  const [editor, setEditor] = useState<Editor>();
  const editable = Boolean(state && !state.terminalState);
  const followUp = state?.followUp ?? null;
  const editingTitle = {
    "follow-up": followUp ? "Edit follow-up" : "Set follow-up",
    close: "Close inquiry",
  };

  const heading = useRef<HTMLHeadingElement>(null);

  const editing = useRef(false);

  // The dialog returns focus to its trigger. Closing the inquiry, here or
  // elsewhere, removes that trigger, so focus moves to the heading.
  useEffect(() => {
    if (editor && editable) {
      editing.current = true;

      return;
    }

    if (editor) setEditor(undefined);

    if (editing.current && !editable) heading.current?.focus();

    editing.current = false;
  }, [editor, editable]);

  async function saveEditor(section: Editor, action: InquiryWorkflowAction) {
    if (await save(section, action)) setEditor(undefined);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);

    switch (editor) {
      case "follow-up":
        void saveEditor(editor, {
          kind: "set_follow_up",
          action: text(data, "action"),
          dueOn: text(data, "dueOn"),
        });
        break;
      case "close":
        void saveEditor(editor, {
          kind: "close",
          reason: text(data, "reason") as Extract<
            InquiryWorkflowAction,
            { kind: "close" }
          >["reason"],
          note: text(data, "note") || null,
          publicExplanation: text(data, "publicExplanation") || null,
        });
        break;
    }
  }

  // Keep the record in the same position so it stays mounted after loading.
  if (!state)
    return (
      <>
        {null}
        {record}
      </>
    );

  return (
    <>
      <aside className="event-overview-actions" aria-label="Next steps">
        <section className="event-overview-section">
          <h2 ref={heading} tabIndex={-1}>
            Follow-up
          </h2>
          {!followUp && (
            <p className="inquiry-secondary">No follow-up scheduled.</p>
          )}
          {/* One element for both states, so the dialog can return focus. */}
          {editable && (
            <Button
              aria-describedby={manageBlocked ? lineId : undefined}
              variant={followUp ? "plain" : "secondary"}
              size={followUp ? "icon" : "default"}
              icon={followUp ? "edit" : "calendar"}
              className={followUp ? undefined : "event-overview-action"}
              aria-label={followUp ? editingTitle["follow-up"] : undefined}
              aria-haspopup="dialog"
              disabled={!!manageBlocked || pending}
              onClick={() => setEditor("follow-up")}
            >
              {followUp ? null : editingTitle["follow-up"]}
            </Button>
          )}
          {followUp && (
            <div className="event-overview-follow-up">
              {followUp.dueOn && (
                <p className="event-overview-date">
                  <Icon name="calendar" size={16} />
                  <time dateTime={followUp.dueOn}>
                    {bookingDate(followUp.dueOn)}
                  </time>
                </p>
              )}
              <p className="inquiry-notes">{followUp.action}</p>
            </div>
          )}
        </section>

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
      </aside>

      {record}

      <div className="event-overview-footer">
        <details>
          <summary>
            <Icon name="chevron" size={16} />
            Private history
          </summary>
          {state.history.length === 0 ? (
            <p className="inquiry-secondary">No history yet.</p>
          ) : (
            <ol className="inquiry-workflow-history">
              {state.history.map((item) => (
                <li key={item.id}>
                  <strong>{item.summary}</strong>
                  <time className="inquiry-secondary" dateTime={item.at}>
                    {formatEnPhDateTime(new Date(item.at), state.timeZone)}
                  </time>
                  {item.note && <p className="inquiry-notes">{item.note}</p>}
                  {item.scope.length > 0 && (
                    <dl className="inquiry-fields">
                      {item.scope.map((entry, index) => (
                        <div key={index}>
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
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void moreHistory()}
            >
              Load older history
            </Button>
          )}
          {feedback("history")}
        </details>
        {editable && (
          <Button
            aria-describedby={manageBlocked ? lineId : undefined}
            variant="link"
            className="event-overview-action event-overview-close"
            aria-haspopup="dialog"
            disabled={!!manageBlocked || pending}
            onClick={() => setEditor("close")}
          >
            Close inquiry
          </Button>
        )}
      </div>

      {editor && editable && (
        <Dialog
          title={editingTitle[editor]}
          className="event-overview-editor"
          onClose={() => {
            if (!pending) setEditor(undefined);
          }}
        >
          <form onSubmit={submit} autoComplete="off">
            <fieldset disabled={pending}>
              {editor === "follow-up" && (
                <FollowUpFields followUp={followUp} timeZone={state.timeZone} />
              )}
              {editor === "close" && (
                <>
                  <FormField label="Reason">
                    {(props) => (
                      <Select {...props} name="reason">
                        <option value="date_unavailable">
                          Date unavailable
                        </option>
                        <option value="client_declined">Client declined</option>
                        <option value="no_response">No response</option>
                        <option value="other">Other</option>
                      </Select>
                    )}
                  </FormField>
                  <FormField
                    label="Private note"
                    description="Required when the reason is Other."
                  >
                    {(props) => (
                      <Textarea
                        {...props}
                        name="note"
                        maxLength={limits.staffNote}
                      />
                    )}
                  </FormField>
                  <FormField label="Customer explanation (optional)">
                    {(props) => (
                      <Textarea
                        {...props}
                        name="publicExplanation"
                        maxLength={limits.publicExplanation}
                      />
                    )}
                  </FormField>
                </>
              )}
            </fieldset>
            {feedback(editor)}
            <div className="event-overview-editor-actions">
              {editor === "follow-up" && followUp && (
                <Button
                  aria-describedby={manageBlocked ? submitId : undefined}
                  variant="plain"
                  disabled={!!manageBlocked || pending}
                  onClick={() =>
                    void saveEditor("follow-up", { kind: "complete_follow_up" })
                  }
                >
                  Complete follow-up
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => setEditor(undefined)}
              >
                Cancel
              </Button>
              {manageBlocked && <p id={submitId}>{manageBlocked}</p>}
              <Button
                aria-describedby={manageBlocked ? submitId : undefined}
                disabled={!!manageBlocked}
                type="submit"
                variant={editor === "close" ? "danger" : "primary"}
                pending={pending}
              >
                {editor === "follow-up" ? "Save follow-up" : "Close inquiry"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
