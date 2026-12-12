import { useId, useState, type ReactNode } from "react";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryConsultation,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  Button,
  Icon,
  Input,
  Panel,
  Select,
  Textarea,
} from "@event-management/ui";
import { formatClockTime } from "../../../../lib/utils/formatting/dates";

type Save = (action: InquiryWorkflowAction) => Promise<boolean | undefined>;

const value = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();

function AppointmentForm({
  appointment,
  timeZone,
  pending,
  save,
}: {
  appointment?: InquiryConsultation;
  timeZone: string;
  pending: boolean;
  save: Save;
}) {
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const details = {
          type: value(data, "type") as "call" | "visit",
          date: value(data, "date"),
          time: value(data, "time"),
          location: value(data, "location"),
        };
        const saved = await save(
          appointment
            ? {
                kind: "reschedule_consultation",
                consultationId: appointment.id,
                ...details,
              }
            : { kind: "schedule_consultation", ...details },
        );

        if (saved && !appointment) form.reset();
      }}
    >
      <label>
        Type
        <Select name="type" defaultValue={appointment?.kind ?? "call"}>
          <option value="call">Video call</option>
          <option value="visit">Site visit</option>
        </Select>
      </label>
      <label>
        Date
        <Input
          name="date"
          type="date"
          required
          defaultValue={appointment?.date ?? ""}
        />
      </label>
      <label>
        Time ({appointment?.timeZone ?? timeZone})
        <Input
          name="time"
          type="time"
          required
          defaultValue={appointment?.time ?? ""}
        />
      </label>
      <label>
        HTTPS meeting link for a call, or address for a visit
        <Input
          name="location"
          required
          maxLength={limits.location}
          defaultValue={appointment?.location ?? ""}
        />
      </label>
      <p className="inquiry-secondary">
        The customer will see the appointment details in Messages.
      </p>
      <Button type="submit" pending={pending}>
        {appointment ? "Save new schedule" : "Schedule consultation"}
      </Button>
    </form>
  );
}

function Appointment({
  appointment,
  pending,
  state,
  save,
  feedback,
}: {
  appointment: InquiryConsultation;
  pending: boolean;
  state: InquiryWorkflow;
  save: Save;
  feedback: ReactNode;
}) {
  const [editor, setEditor] = useState<"move" | "outcome" | null>(null);
  const editable = !state.terminalState && appointment.status === "scheduled";
  const title = appointment.kind === "call" ? "Video call" : "Site visit";
  const label = `${title} · ${appointment.date} · ${formatClockTime(appointment.time)} (${appointment.timeZone})`;

  const saveChange: Save = async (action) => {
    const saved = await save(action);

    if (saved) setEditor(null);

    return saved;
  };

  return (
    <details aria-label={label}>
      <summary>
        <span>{label}</span>
        <small className="inquiry-consultation-status">
          {appointment.status}
        </small>
        <Icon name="chevron" size={16} />
      </summary>
      <div className="inquiry-workflow-body">
        <p>{appointment.location}</p>
        {appointment.decisions && (
          <p>
            <strong>Private decisions</strong>
            <br />
            {appointment.decisions}
          </p>
        )}
        {editable && (
          <div className="inquiry-workflow-actions">
            <Button
              variant="secondary"
              disabled={pending}
              aria-expanded={editor === "move"}
              onClick={() => setEditor(editor === "move" ? null : "move")}
            >
              Reschedule
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              aria-expanded={editor === "outcome"}
              onClick={() => setEditor(editor === "outcome" ? null : "outcome")}
            >
              Record outcome
            </Button>
            <Button
              variant="danger"
              disabled={pending}
              onClick={() =>
                void saveChange({
                  kind: "cancel_consultation",
                  consultationId: appointment.id,
                })
              }
            >
              Cancel consultation
            </Button>
          </div>
        )}
        {editable && editor === "move" && (
          <AppointmentForm
            appointment={appointment}
            timeZone={state.timeZone}
            pending={pending}
            save={saveChange}
          />
        )}
        {editable && editor === "outcome" && (
          <form
            className="inquiry-consultation-outcome"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void saveChange({
                kind: "record_consultation_outcome",
                consultationId: appointment.id,
                decisions: value(data, "decisions"),
                nextAction: value(data, "nextAction"),
                dueOn: value(data, "dueOn") || null,
              });
            }}
          >
            <label>
              Private decisions
              <Textarea
                name="decisions"
                required
                maxLength={limits.decisions}
              />
            </label>
            {state.followUp && (
              <p>
                This replaces the current next action, {state.followUp.action}.
              </p>
            )}
            <label>
              Next action
              <Input name="nextAction" required maxLength={limits.nextAction} />
            </label>
            <label>
              Due date (optional, {state.timeZone})
              <Input name="dueOn" type="date" />
            </label>
            <Button type="submit" pending={pending}>
              Save outcome
            </Button>
          </form>
        )}
        {feedback}
      </div>
    </details>
  );
}

export function InquiryConsultations({
  state,
  pending,
  save,
  feedback,
}: {
  state: InquiryWorkflow;
  pending: boolean;
  save: Save;
  feedback: (id?: string) => ReactNode;
}) {
  const titleId = useId();

  return (
    <Panel
      as="section"
      className="inquiry-drawer-section inquiry-workflow-group inquiry-consultations"
      aria-labelledby={titleId}
    >
      <h3 id={titleId}>Consultations</h3>
      {!state.terminalState && (
        <details>
          <summary>
            Add consultation
            <Icon name="chevron" size={16} />
          </summary>
          <div className="inquiry-workflow-body">
            <AppointmentForm
              timeZone={state.timeZone}
              pending={pending}
              save={save}
            />
            {feedback()}
          </div>
        </details>
      )}
      {!state.consultations.length && (
        <p className="inquiry-secondary">No consultations yet.</p>
      )}
      {state.consultations.map((appointment) => (
        <Appointment
          key={appointment.id}
          appointment={appointment}
          pending={pending}
          state={state}
          save={save}
          feedback={feedback(appointment.id)}
        />
      ))}
    </Panel>
  );
}
