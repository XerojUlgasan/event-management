import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  NativeDialog,
} from "@event-management/ui";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { BookingNoteField } from "./BookingNoteField";
import { InquiryDatePicker } from "./InquiryDatePicker";
import {
  dateError,
  earliestSelectableEventDate,
} from "../../lib/utils/booking-requests/booking-dates";
import {
  formatClockTime,
  formatEnPhDate,
} from "../../lib/utils/formatting/dates";
import "../../styles/booking-requests/booking-wizard-schedule.css";

export type Day = {
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  notes: string;
};

const validDate = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  !Number.isNaN(Date.parse(date + "T00:00:00Z")) &&
  new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date;

const validTime = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);

export function dayError(day: Day, days: Day[], index: number): string {
  const problem = dateError(
    day.startDate,
    index,
    days.map((d) => d.startDate),
    earliestSelectableEventDate(),
  );

  if (problem) return problem;

  if (!validTime(day.startTime)) return "Enter a valid start time.";

  if (
    day.notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH ||
    day.notes.includes("\0")
  )
    return "Check the note.";

  return "";
}

const dateLabel = (date: string) =>
  formatEnPhDate(new Date(date + "T00:00:00Z"), "UTC");

export function scheduleLabel(day: Day): string {
  if (!validDate(day.startDate) || !validTime(day.startTime))
    return "Schedule incomplete";

  return `${dateLabel(day.startDate)}, ${scheduleTimeLabel(day)}`;
}

export function scheduleTimeLabel(day: Day) {
  const start = formatClockTime(day.startTime);

  if (!validDate(day.endDate) || !validTime(day.endTime)) return start;

  const endDate =
    day.endDate !== day.startDate ? `${dateLabel(day.endDate)}, ` : "";

  return `${start} – ${endDate}${formatClockTime(day.endTime)}`;
}

function Calendar({
  day,
  days,
  index,
  onSelect,
  onClose,
}: {
  day: Day;
  days: Day[];
  index: number;
  onSelect: (v: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const today = calendarDateInTimeZone(new Date(), "Asia/Manila");
  useLayoutEffect(() => {
    const node = ref.current;
    node?.showModal();
    node
      ?.querySelector<HTMLButtonElement>('td > button[tabindex="0"]')
      ?.focus();

    return () => {
      if (node?.open) node.close();
    };
  }, []);
  function choose(value: string) {
    const startError = dateError(
      value,
      index,
      days.map((d, i) => (i === index ? value : d.startDate)),
      earliestSelectableEventDate(),
    );

    if (startError) {
      setError(
        value < earliestSelectableEventDate()
          ? "Choose tomorrow or a later date."
          : startError,
      );

      return;
    }

    onSelect(value);
  }

  return (
    <NativeDialog
      ref={ref}
      className="schedule-calendar-dialog"
      aria-label="Choose start date"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="schedule-calendar">
        <div className="schedule-calendar-title">
          <strong>Choose start date</strong>
          <Button
            variant="plain"
            size="icon"
            icon="close"
            aria-label="Close calendar"
            onClick={onClose}
          />
        </div>
        <div className="schedule-picker">
          <InquiryDatePicker
            name="schedule-start"
            label="start date"
            today={today}
            date={day.startDate || earliestSelectableEventDate()}
            onChange={choose}
          />
        </div>
        {error && (
          <p className="schedule-error" tabIndex={-1} role="alert">
            {error}
          </p>
        )}
      </div>
    </NativeDialog>
  );
}

function Editor({
  day,
  days,
  index,
  onChange,
  onDone,
}: {
  day: Day;
  days: Day[];
  index: number;
  onChange: (d: Day) => void;
  onDone: () => void;
}) {
  const [calendar, setCalendar] = useState(false);
  const [error, setError] = useState("");
  const startInput = useRef<HTMLInputElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);

  const focusAfterCalendar = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!calendar && focusAfterCalendar.current) {
      focusAfterCalendar.current.focus();
      focusAfterCalendar.current = null;
    }
  }, [calendar]);
  function update(fields: Partial<Day>) {
    onChange({ ...day, ...fields });
    setError("");
  }
  function selectDate(value: string) {
    update({ startDate: value });
    focusAfterCalendar.current = startInput.current;
    setCalendar(false);
  }
  function chooseTime(time: string) {
    update({ startTime: time });

    if (!day.startDate) startButton.current?.focus();
    else document.getElementById("finish-day")?.focus();
  }

  return (
    <form
      className="schedule-editor"
      id="schedule-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const message = dayError(day, days, index);

        if (!message) {
          onDone();

          return;
        }

        setError(message);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(".schedule-editor .schedule-error")
            ?.focus(),
        );
      }}
    >
      <div className="schedule-range">
        <div className="schedule-part">
          <span className="schedule-label">Start date</span>
          <Button
            ref={startButton}
            className="schedule-date-button"
            variant="secondary"
            icon="calendar"
            aria-label={`Start date: ${day.startDate ? dateLabel(day.startDate) : "Choose date"}`}
            aria-haspopup="dialog"
            onClick={() => setCalendar(true)}
          >
            {day.startDate ? dateLabel(day.startDate) : "Choose date"}
          </Button>
        </div>
        <div className="schedule-part">
          <FormField label="Start time">
            {(field) => (
              <Input
                {...field}
                ref={startInput}
                type="time"
                value={day.startTime}
                onChange={(e) => update({ startTime: e.currentTarget.value })}
              />
            )}
          </FormField>
          <div
            className="schedule-presets"
            role="group"
            aria-label="Quick start time"
          >
            {["09:00", "15:00", "18:00", "22:00"].map((time) => (
              <Button
                key={time}
                variant="secondary"
                size="small"
                aria-pressed={day.startTime === time}
                onClick={() => chooseTime(time)}
              >
                {formatClockTime(time)}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <p className="schedule-status" role="status">
        {day.endTime
          ? `Ends at ${formatClockTime(day.endTime)}${day.endDate !== day.startDate ? ` on ${dateLabel(day.endDate)}` : ""} (PHT).`
          : "End time is set from your selections. The organizer will confirm it if there’s no duration."}
      </p>
      <div className="schedule-extra">
        <BookingNoteField
          label="Note (optional)"
          maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
          placeholder="Add a note for this date…"
          value={day.notes}
          onChange={(notes) => update({ notes })}
        />
      </div>
      {error && (
        <p className="schedule-error" tabIndex={-1} role="alert">
          {error}
        </p>
      )}
      {calendar && (
        <Calendar
          day={day}
          days={days}
          index={index}
          onSelect={selectDate}
          onClose={() => {
            focusAfterCalendar.current = startButton.current;
            setCalendar(false);
          }}
        />
      )}
    </form>
  );
}

export function BookingWizardSchedule({
  days,
  onChange,
  active,
  onActive,
  onFinished,
  issue,
}: {
  days: Day[];
  onChange: (d: Day[]) => void;
  active: number | null;
  onActive: (n: number | null) => void;
  onFinished: () => void;
  issue: string;
}) {
  const headers = useRef<Array<HTMLButtonElement | null>>([]);
  const focusNext = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusNext.current !== null && active === focusNext.current) {
      headers.current[focusNext.current]?.focus();
      focusNext.current = null;
    }
  }, [active]);

  return (
    <div className="schedule-list">
      {issue && (
        <p className="schedule-error" tabIndex={-1} role="alert">
          {issue}
        </p>
      )}
      {days.map((day, index) => (
        <section className="schedule-day" key={index}>
          <Button
            variant="plain"
            ref={(el) => {
              headers.current[index] = el;
            }}
            className="schedule-day-toggle"
            aria-expanded={active === index}
            aria-controls={`schedule-panel-${index}`}
            onClick={() => onActive(active === index ? null : index)}
          >
            <span>
              <strong>Day {index + 1}</strong>
              <small>{scheduleLabel(day)}</small>
            </span>
            <Icon name="chevron" size={18} />
          </Button>
          {active === index && (
            <div id={`schedule-panel-${index}`}>
              <Editor
                day={day}
                days={days}
                index={index}
                onChange={(d) =>
                  onChange(days.map((item, i) => (i === index ? d : item)))
                }
                onDone={() => {
                  const next = days.findIndex(
                    (d, i) => i !== index && !!dayError(d, days, i),
                  );

                  if (next < 0) {
                    onActive(null);
                    onFinished();
                  } else {
                    focusNext.current = next;
                    onActive(next);
                  }
                }}
              />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
