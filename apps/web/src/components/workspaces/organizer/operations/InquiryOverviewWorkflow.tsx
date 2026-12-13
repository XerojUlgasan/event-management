import { useState, type ReactNode, type SubmitEvent } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryAgreedScope,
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
import { formatBudget } from "../../../../lib/utils/formatting/money";
import {
  InquiryConsultations,
  InquiryDatePicker,
  shiftInquiryDate,
} from "./InquiryConsultations";
import { formatWorkflowValue } from "./InquiryPlanning";
import type { WorkflowSection } from "./InquiryWorkflowPanel";

type Editor = "agreement" | "follow-up" | "close";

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

const agreementFields = [
  ["guestCount", "Guest count", "number"],
  ["budget", "Budget", "text"],
] as const;

export function InquiryOverviewWorkflow({
  state,
  eventType,
  pending,
  feedback,
  save,
  moreHistory,
}: {
  state: InquiryWorkflow;
  eventType: string;
  pending: boolean;
  feedback: (section: WorkflowSection) => ReactNode;
  save: (
    section: WorkflowSection,
    action: InquiryWorkflowAction,
  ) => Promise<boolean | undefined>;
  moreHistory: () => Promise<void>;
}) {
  const [editor, setEditor] = useState<Editor>();
  const readOnly = Boolean(state.terminalState);
  const { resolvedDetails, agreedDetails, followUp } = state;
  const [agreementBase, setAgreementBase] = useState(resolvedDetails);
  const editingTitle = {
    agreement: "Edit agreed details",
    "follow-up": followUp ? "Edit follow-up" : "Set follow-up",
    close: "Close inquiry",
  };

  async function saveEditor(section: Editor, action: InquiryWorkflowAction) {
    if (await save(section, action)) setEditor(undefined);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);

    switch (editor) {
      case "agreement": {
        const scope: InquiryAgreedScope = {};
        const guests = text(data, "guestCount");
        const budget = text(data, "budget");

        if (
          guests !== String(agreementBase.guestCount ?? "") ||
          (guests && agreedDetails.guestCount === undefined)
        )
          scope.guestCount = guests ? Number(guests) : null;

        if (
          budget !== (agreementBase.budget ?? "") ||
          (budget && agreedDetails.budget === undefined)
        )
          scope.budget = budget || null;

        if (Object.keys(scope).length) {
          void saveEditor(editor, { kind: "record_agreement", scope });
        } else {
          setEditor(undefined);
        }

        break;
      }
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

  return (
    <>
      <section className="event-overview-section">
        <h2>Agreed details</h2>
        <dl className="event-overview-facts">
          <div>
            <dt>Event</dt>
            <dd>{eventType}</dd>
          </div>
          <div>
            <dt>Guests</dt>
            <dd>
              {resolvedDetails.guestCount?.toLocaleString("en-PH") ??
                "Not provided"}
            </dd>
          </div>
          <div>
            <dt>Budget</dt>
            <dd>{formatBudget(resolvedDetails.budget ?? null)}</dd>
          </div>
          {agreedDetails.packageName && (
            <div>
              <dt>Package</dt>
              <dd>{agreedDetails.packageName}</dd>
            </div>
          )}
          {agreedDetails.commitments && (
            <div>
              <dt>Commitments</dt>
              <dd>{agreedDetails.commitments}</dd>
            </div>
          )}
        </dl>
        {!readOnly && (
          <Button
            variant="secondary"
            icon="edit"
            className="event-overview-action"
            aria-haspopup="dialog"
            disabled={pending}
            onClick={() => {
              setAgreementBase(resolvedDetails);
              setEditor("agreement");
            }}
          >
            {editingTitle.agreement}
          </Button>
        )}
      </section>

      <section className="event-overview-section">
        <h2>Follow-up</h2>
        {followUp ? (
          <>
            {followUp.dueOn && (
              <p className="event-overview-date">
                <Icon name="calendar" size={16} />
                <time dateTime={followUp.dueOn}>
                  {bookingDate(followUp.dueOn)}
                </time>
              </p>
            )}
            <p className="inquiry-notes">{followUp.action}</p>
          </>
        ) : (
          <p className="inquiry-secondary">No follow-up scheduled.</p>
        )}
        {!readOnly && (
          <Button
            variant="secondary"
            icon={followUp ? "edit" : "calendar"}
            className="event-overview-action"
            aria-haspopup="dialog"
            disabled={pending}
            onClick={() => setEditor("follow-up")}
          >
            {editingTitle["follow-up"]}
          </Button>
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

      <div className="event-overview-footer">
        <details>
          <summary>Private history</summary>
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
        {!readOnly && (
          <Button
            variant="link"
            className="event-overview-action event-overview-close"
            aria-haspopup="dialog"
            disabled={pending}
            onClick={() => setEditor("close")}
          >
            Close inquiry
          </Button>
        )}
      </div>

      {editor && !readOnly && (
        <Dialog
          title={editingTitle[editor]}
          className="event-overview-editor"
          onClose={() => {
            if (!pending) setEditor(undefined);
          }}
        >
          <form onSubmit={submit} autoComplete="off">
            <fieldset disabled={pending}>
              {editor === "agreement" &&
                agreementFields.map(([key, label, type]) => (
                  <FormField key={key} label={label}>
                    {(props) => (
                      <Input
                        {...props}
                        name={key}
                        type={type}
                        min={type === "number" ? 1 : undefined}
                        max={type === "number" ? limits.guestCount : undefined}
                        maxLength={type === "text" ? limits.budget : undefined}
                        defaultValue={agreementBase[key] ?? ""}
                      />
                    )}
                  </FormField>
                ))}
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
                  variant="plain"
                  disabled={pending}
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
              <Button
                type="submit"
                variant={editor === "close" ? "danger" : "primary"}
                pending={pending}
              >
                {editor === "agreement"
                  ? "Save details"
                  : editor === "follow-up"
                    ? "Save follow-up"
                    : "Close inquiry"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
