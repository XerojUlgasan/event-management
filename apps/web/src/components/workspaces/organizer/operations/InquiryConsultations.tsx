import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryConsultation,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  Badge,
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Textarea,
} from "@event-management/ui";
import {
  formatClockTime,
  formatEnPh,
  formatEnPhDate,
} from "../../../../lib/utils/formatting/dates";
import { InquiryTimePicker } from "./InquiryTimePicker";
import "../../../../styles/workspaces/organizer/inquiry-consultations.css";

type Save = (action: InquiryWorkflowAction) => Promise<boolean | undefined>;

type Editor = { kind: "add" } | { kind: "edit"; id: string };

type AppointmentView = "schedule" | "outcome" | "cancel";

const consultationTypes = { visit: "Site visit", call: "Video call" } as const;

const statuses = {
  scheduled: { label: "Scheduled", tone: "info" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
} as const;

const timeSlots = [
  "09:00",
  "10:00",
  "11:00",
  "12:00",
  "13:00",
  "14:00",
  "15:00",
  "16:00",
  "17:00",
];

const shortcuts = [
  { offset: 0, label: "Today" },
  { offset: 1, label: "Tomorrow" },
  { offset: 7, label: "In a week" },
];

const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const dayOffsets: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

const earliestDate = "0001-01-01";
const latestDate = "9999-12-31";

const value = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();

const civilDay = (date: string) => new Date(`${date}T00:00:00Z`);

const dateLabel = (date: string) => formatEnPhDate(civilDay(date), "UTC");

export function shiftInquiryDate(date: string, offset: number) {
  const next = civilDay(date);
  next.setUTCDate(next.getUTCDate() + offset);

  return next.toISOString().slice(0, 10);
}

export function InquiryDatePicker({
  date,
  today,
  name,
  label,
  onChange,
  presentation = "responsive",
  clearable = false,
}: {
  date: string;
  today: string;
  name: string;
  label: string;
  onChange: (date: string) => void;
  presentation?: "responsive" | "inline" | "disclosure";
  clearable?: boolean;
}) {
  const monthId = useId();
  const gridId = useId();
  const [cursor, setCursor] = useState(date || today);
  const [expanded, setExpanded] = useState(false);
  const currentDay = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const displayedDate = date ? dateLabel(date) : "Choose a date";
  const focusDay = useRef(false);
  const first = `${cursor.slice(0, 7)}-01`;
  const month = civilDay(first);
  const end = civilDay(first);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const offset = month.getUTCDay();
  const dayCount = end.getUTCDate();

  useEffect(() => {
    if (focusDay.current) {
      currentDay.current?.focus();
      focusDay.current = false;
    }
  }, [cursor]);

  function select(next: string) {
    setCursor(next || today);
    onChange(next);

    if (presentation === "disclosure") {
      setExpanded(false);
      toggle.current?.focus();
    }
  }

  function moveMonth(amount: number) {
    const next = civilDay(first);
    next.setUTCMonth(next.getUTCMonth() + amount);
    const target = next.toISOString().slice(0, 10);
    setCursor(date.startsWith(target.slice(0, 7)) ? date : target);
  }

  return (
    <fieldset className="inquiry-consultation-date">
      <legend>
        {label}
        {clearable && " (optional)"}
      </legend>
      <Input variant="plain" name={name} type="hidden" value={date} />
      {presentation !== "disclosure" && (
        <output className="inquiry-consultation-date-value">
          {displayedDate}
        </output>
      )}
      {presentation !== "inline" && (
        <Button
          ref={toggle}
          className={
            presentation === "responsive"
              ? "inquiry-consultation-calendar-toggle"
              : undefined
          }
          variant="secondary"
          size="small"
          icon="calendar"
          aria-label={`${label}, ${displayedDate}`}
          aria-controls={gridId}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {displayedDate}
          <Icon name="chevron" size={14} />
        </Button>
      )}
      {clearable && date && (
        <Button variant="plain" size="small" onClick={() => select("")}>
          Clear {label.toLowerCase()}
        </Button>
      )}
      <div
        id={presentation === "disclosure" ? gridId : undefined}
        hidden={presentation === "disclosure" && !expanded}
        onKeyDown={(event) => {
          if (presentation !== "disclosure" || event.key !== "Escape") return;

          event.stopPropagation();
          setExpanded(false);
          toggle.current?.focus();
        }}
      >
        <div className="inquiry-consultation-options">
          {shortcuts.map(({ offset, label }) => {
            const next = shiftInquiryDate(today, offset);

            return (
              <Button
                key={label}
                size="small"
                variant="secondary"
                aria-pressed={date === next}
                disabled={next < earliestDate || next > latestDate}
                onClick={() => select(next)}
              >
                {label}
              </Button>
            );
          })}
        </div>
        <div
          id={presentation === "responsive" ? gridId : undefined}
          className="inquiry-consultation-calendar"
          data-expanded={presentation !== "responsive" || expanded}
        >
          <div className="inquiry-consultation-calendar-header">
            <Button
              variant="plain"
              size="icon"
              aria-label="Previous month"
              disabled={first === earliestDate}
              onClick={() => moveMonth(-1)}
            >
              <Icon
                name="chevron"
                className="inquiry-consultation-previous"
                size={16}
              />
            </Button>
            <strong id={monthId} aria-live="polite">
              {formatEnPh(month, {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              })}
            </strong>
            <Button
              variant="plain"
              size="icon"
              aria-label="Next month"
              disabled={first === "9999-12-01"}
              onClick={() => moveMonth(1)}
            >
              <Icon name="chevron" size={16} />
            </Button>
          </div>
          <table role="grid" aria-labelledby={monthId}>
            <thead>
              <tr>
                {weekdays.map((day) => (
                  <th key={day} scope="col" abbr={day}>
                    {day.slice(0, 2)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from(
                { length: Math.ceil((offset + dayCount) / 7) },
                (_, week) => (
                  <tr key={week}>
                    {weekdays.map((weekday, index) => {
                      const day = week * 7 + index - offset + 1;

                      if (day < 1 || day > dayCount)
                        return <td key={weekday} />;

                      const key = shiftInquiryDate(first, day - 1);

                      return (
                        <td key={weekday} aria-selected={key === date}>
                          <Button
                            variant="plain"
                            tabIndex={key === cursor ? 0 : -1}
                            ref={key === cursor ? currentDay : undefined}
                            aria-label={formatEnPh(civilDay(key), {
                              dateStyle: "full",
                              timeZone: "UTC",
                            })}
                            aria-current={key === today ? "date" : undefined}
                            onClick={() => select(key)}
                            onKeyDown={(event) => {
                              const delta = dayOffsets[event.key];

                              if (delta === undefined) return;

                              event.preventDefault();
                              const next = shiftInquiryDate(key, delta);

                              if (next < earliestDate || next > latestDate)
                                return;

                              focusDay.current = true;
                              setCursor(next);
                            }}
                          >
                            {day}
                          </Button>
                        </td>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </fieldset>
  );
}

function AppointmentForm({
  appointment,
  timeZone,
  pending,
  save,
  feedback,
  onClose,
  onViewChange,
}: {
  appointment?: InquiryConsultation;
  timeZone: string;
  pending: boolean;
  save: Save;
  feedback: ReactNode;
  onClose: () => void;
  onViewChange: (view: AppointmentView) => void;
}) {
  const [today] = useState(() => calendarDateInTimeZone(new Date(), timeZone));

  const [date, setDate] = useState(
    appointment?.date ?? shiftInquiryDate(today, 1),
  );
  const [time, setTime] = useState(appointment?.time ?? "");
  const [type, setType] = useState(appointment?.kind ?? "visit");
  const [locations, setLocations] = useState({
    call: appointment?.kind === "call" ? appointment.location : "",
    visit: appointment?.kind === "visit" ? appointment.location : "",
  });

  const locationProps = {
    name: "location",
    required: true,
    maxLength: limits.location,
    value: locations[type],
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setLocations({ ...locations, [type]: event.target.value }),
  };

  return (
    <form
      className="inquiry-consultation-form"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();

        if (pending) return;

        const data = new FormData(event.currentTarget);
        const details = { type, date, time, location: value(data, "location") };
        void save(
          appointment
            ? {
                kind: "reschedule_consultation",
                consultationId: appointment.id,
                ...details,
              }
            : { kind: "schedule_consultation", ...details },
        );
      }}
    >
      <div className="inquiry-consultation-body">
        <div className="inquiry-consultation-schedule">
          <InquiryDatePicker
            date={date}
            today={today}
            name="date"
            label="Date"
            onChange={setDate}
          />
          <div className="inquiry-consultation-time-column">
            <fieldset>
              <legend>Type</legend>
              <div className="inquiry-consultation-types">
                {(["visit", "call"] as const).map((kind) => (
                  <label key={kind}>
                    <Input
                      variant="plain"
                      name="type"
                      type="radio"
                      value={kind}
                      checked={type === kind}
                      onChange={() => setType(kind)}
                    />
                    <span>{consultationTypes[kind]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {type === "call" ? (
              <FormField label="Meeting link" description="Use an HTTPS link.">
                {(field) => (
                  <Input
                    {...field}
                    {...locationProps}
                    type="url"
                    spellCheck={false}
                  />
                )}
              </FormField>
            ) : (
              <FormField label="Site address">
                {(field) => <Textarea {...field} {...locationProps} rows={2} />}
              </FormField>
            )}
            <InquiryTimePicker
              label={`Time (${timeZone})`}
              name="time"
              time={time}
              choices={timeSlots}
              required
              onChange={setTime}
            />
          </div>
        </div>
        <p className="inquiry-secondary">
          The customer will see the appointment details in Messages.
        </p>
        {feedback}
      </div>
      <div className="inquiry-consultation-footer">
        {appointment && (
          <div className="inquiry-consultation-other-actions">
            <Button
              size="small"
              variant="secondary"
              disabled={pending}
              onClick={() => onViewChange("outcome")}
            >
              Record outcome
            </Button>
            <Button
              size="small"
              variant="danger"
              disabled={pending}
              onClick={() => onViewChange("cancel")}
            >
              Cancel consultation
            </Button>
          </div>
        )}
        <Button variant="secondary" disabled={pending} onClick={onClose}>
          Close
        </Button>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save consultation"}
        </Button>
      </div>
    </form>
  );
}

function AppointmentDialog({
  appointment,
  state,
  pending,
  save,
  feedback,
  onClose,
}: {
  appointment?: InquiryConsultation;
  state: InquiryWorkflow;
  pending: boolean;
  save: Save;
  feedback: ReactNode;
  onClose: (openerRemoved?: boolean) => void;
}) {
  const [view, setView] = useState<AppointmentView>("schedule");
  const back = useRef<HTMLButtonElement>(null);
  const viewOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (view === "schedule") viewOpener.current?.focus();
    else back.current?.focus();
  }, [view]);

  const complete: Save = async (action) => {
    const saved = await save(action);

    if (saved)
      onClose(
        action.kind === "cancel_consultation" ||
          action.kind === "record_consultation_outcome",
      );

    return saved;
  };

  const title = {
    schedule: appointment ? "Edit consultation" : "Add consultation",
    outcome: "Record consultation outcome",
    cancel: "Cancel consultation",
  }[view];

  return (
    <Dialog
      className={`inquiry-consultation-dialog${view === "schedule" ? " inquiry-consultation-dialog-wide" : ""}`}
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div hidden={view !== "schedule"}>
        <AppointmentForm
          appointment={appointment}
          timeZone={appointment?.timeZone ?? state.timeZone}
          pending={pending}
          save={complete}
          feedback={view === "schedule" ? feedback : null}
          onClose={() => onClose()}
          onViewChange={(next) => {
            if (document.activeElement instanceof HTMLElement)
              viewOpener.current = document.activeElement;

            setView(next);
          }}
        />
      </div>
      {appointment && view === "outcome" && (
        <form
          className="inquiry-consultation-form"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();

            if (pending) return;

            const data = new FormData(event.currentTarget);
            void complete({
              kind: "record_consultation_outcome",
              consultationId: appointment.id,
              decisions: value(data, "decisions"),
              nextAction: value(data, "nextAction"),
              dueOn: value(data, "dueOn") || null,
            });
          }}
        >
          <div className="inquiry-consultation-body">
            <FormField label="Private decisions">
              {(field) => (
                <Textarea
                  {...field}
                  name="decisions"
                  required
                  maxLength={limits.decisions}
                />
              )}
            </FormField>
            {state.followUp && (
              <p className="inquiry-secondary">
                This replaces the current next action, {state.followUp.action}.
              </p>
            )}
            <FormField label="Next action">
              {(field) => (
                <Input
                  {...field}
                  name="nextAction"
                  required
                  maxLength={limits.nextAction}
                />
              )}
            </FormField>
            <FormField label={`Due date (optional, ${state.timeZone})`}>
              {(field) => <Input {...field} name="dueOn" type="date" />}
            </FormField>
            {feedback}
          </div>
          <div className="inquiry-consultation-footer">
            <Button
              ref={back}
              variant="secondary"
              disabled={pending}
              onClick={() => setView("schedule")}
            >
              Back
            </Button>
            <Button type="submit" pending={pending}>
              {pending ? "Saving…" : "Save outcome"}
            </Button>
          </div>
        </form>
      )}
      {appointment && view === "cancel" && (
        <>
          <div className="inquiry-consultation-body">
            <p className="inquiry-secondary">
              Cancel the {consultationTypes[appointment.kind].toLowerCase()} on{" "}
              {dateLabel(appointment.date)} at{" "}
              {formatClockTime(appointment.time)} ({appointment.timeZone})? The
              customer will see the cancellation in Messages.
            </p>
            {feedback}
          </div>
          <div className="inquiry-consultation-footer">
            <Button
              ref={back}
              variant="secondary"
              disabled={pending}
              onClick={() => setView("schedule")}
            >
              Keep consultation
            </Button>
            <Button
              variant="danger"
              pending={pending}
              onClick={() =>
                void complete({
                  kind: "cancel_consultation",
                  consultationId: appointment.id,
                })
              }
            >
              {pending ? "Cancelling…" : "Cancel consultation"}
            </Button>
          </div>
        </>
      )}
    </Dialog>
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
  const add = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreSectionFocus = useRef(false);
  const [editor, setEditor] = useState<Editor | null>(null);

  const appointment =
    editor?.kind === "edit"
      ? state.consultations.find(
          ({ id, status }) => id === editor.id && status === "scheduled",
        )
      : undefined;

  const editable = !state.terminalState;
  const activeEditor =
    editable && editor && (editor.kind === "add" || appointment);

  useEffect(() => {
    if (editor && !activeEditor) {
      restoreSectionFocus.current = true;
      setEditor(null);
    }

    if (!editor && !pending && restoreSectionFocus.current) {
      restoreSectionFocus.current = false;
      (add.current ?? heading.current)?.focus();
    }
  }, [activeEditor, editor, pending]);

  return (
    <section className="inquiry-consultations" aria-labelledby={titleId}>
      <h2 id={titleId} ref={heading} tabIndex={-1}>
        Consultations
      </h2>
      {state.consultations.length ? (
        <ul className="inquiry-consultation-list">
          {state.consultations.map((item) => {
            const label = consultationTypes[item.kind];
            const status = statuses[item.status];

            return (
              <li key={item.id}>
                <div className="inquiry-consultation-details">
                  <div>
                    <strong>{label}</strong>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </div>
                  <p>
                    {dateLabel(item.date)} · {formatClockTime(item.time)} (
                    {item.timeZone})
                  </p>
                  <p className="inquiry-secondary">{item.location}</p>
                  {item.decisions && (
                    <p className="inquiry-consultation-decisions">
                      <strong>Private decisions</strong>
                      <br />
                      {item.decisions}
                    </p>
                  )}
                </div>
                {editable && item.status === "scheduled" && (
                  <Button
                    variant="plain"
                    size="icon"
                    icon="edit"
                    disabled={pending}
                    aria-haspopup="dialog"
                    aria-label={`Edit ${label} on ${dateLabel(item.date)} at ${formatClockTime(item.time)}`}
                    onClick={() => setEditor({ kind: "edit", id: item.id })}
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="inquiry-secondary">No consultations scheduled.</p>
      )}
      {editable && (
        <Button
          ref={add}
          className="event-overview-action"
          variant="secondary"
          icon="plus"
          disabled={pending}
          aria-haspopup="dialog"
          onClick={() => setEditor({ kind: "add" })}
        >
          Add consultation
        </Button>
      )}
      {activeEditor && (
        <AppointmentDialog
          appointment={appointment}
          state={state}
          pending={pending}
          save={save}
          feedback={feedback(appointment?.id)}
          onClose={(openerRemoved = false) => {
            restoreSectionFocus.current = openerRemoved;
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}
