import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  NativeDialog,
  Textarea,
} from "@event-management/ui";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { InquiryDatePicker, shiftInquiryDate } from "./InquiryDatePicker";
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
  guestCount: string;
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

  if (!validDate(day.endDate) || day.endDate < day.startDate)
    return "Choose the start date or a later end date.";

  if (!validTime(day.endTime)) return "Enter a valid end time.";

  if (`${day.endDate}T${day.endTime}` <= `${day.startDate}T${day.startTime}`)
    return "End must be after start.";

  if (
    day.guestCount &&
    (!/^\d+$/.test(day.guestCount) ||
      Number(day.guestCount) < 1 ||
      Number(day.guestCount) > 2147483647)
  )
    return "Enter a valid guest count.";

  if (
    day.notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH ||
    day.notes.includes("\0")
  )
    return "Check the day notes.";

  return "";
}

const dateLabel = (date: string) =>
  formatEnPhDate(new Date(date + "T00:00:00Z"), "UTC");

export function scheduleLabel(day: Day): string {
  if (
    !validDate(day.startDate) ||
    !validDate(day.endDate) ||
    !validTime(day.startTime) ||
    !validTime(day.endTime)
  )
    return "Schedule incomplete";

  return `${dateLabel(day.startDate)}, ${formatClockTime(day.startTime)} – ${day.endDate !== day.startDate ? dateLabel(day.endDate) + ", " : ""}${formatClockTime(day.endTime)}`;
}

function durationLabel(day: Day): string {
  if (
    !validDate(day.startDate) ||
    !validDate(day.endDate) ||
    !validTime(day.startTime) ||
    !validTime(day.endTime)
  )
    return "";

  const minutes =
    (Date.parse(`${day.endDate}T${day.endTime}+08:00`) -
      Date.parse(`${day.startDate}T${day.startTime}+08:00`)) /
    60000;

  if (minutes <= 0) return "";

  const days = Math.floor(minutes / 1440),
    hours = Math.floor(minutes / 60) % 24,
    rest = minutes % 60;

  return (
    [
      days ? `${days} ${days === 1 ? "day" : "days"}` : "",
      hours ? `${hours} hr` : "",
      rest ? `${rest} min` : "",
    ]
      .filter(Boolean)
      .join(" ") + " · PHT"
  );
}

type Kind = "start" | "end";

function Calendar({
  kind,
  day,
  days,
  index,
  onSelect,
  onClose,
}: {
  kind: Kind;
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
    const startError =
      kind === "start"
        ? dateError(
            value,
            index,
            days.map((d, i) => (i === index ? value : d.startDate)),
            earliestSelectableEventDate(),
          )
        : "";

    if (
      kind === "start" &&
      days.some((d, i) => i !== index && d.startDate === value)
    ) {
      setError("Choose a different date for each day.");

      return;
    }

    if (startError) {
      setError(
        value < earliestSelectableEventDate()
          ? "Choose tomorrow or a later date."
          : startError,
      );

      return;
    }

    if (kind === "end" && value < day.startDate) {
      setError("Choose the start date or a later date.");

      return;
    }

    onSelect(value);
  }

  return (
    <NativeDialog
      ref={ref}
      className="schedule-calendar-dialog"
      aria-label={`Choose ${kind} date`}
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
          <strong>Choose {kind} date</strong>
          <Button
            variant="plain"
            size="icon"
            icon="close"
            aria-label="Close calendar"
            onClick={onClose}
          />
        </div>
        {kind === "end" && (
          <div className="schedule-shortcuts">
            <Button
              variant="secondary"
              size="small"
              onClick={() => choose(day.startDate)}
            >
              Same day
            </Button>
            <Button
              variant="secondary"
              size="small"
              onClick={() => choose(shiftInquiryDate(day.startDate, 1))}
            >
              Next day
            </Button>
          </div>
        )}
        <div
          className={`schedule-picker ${kind === "end" ? "schedule-picker-end" : ""}`}
        >
          <InquiryDatePicker
            name={`schedule-${kind}`}
            label={`${kind} date`}
            today={today}
            date={
              (kind === "start" ? day.startDate : day.endDate) ||
              earliestSelectableEventDate()
            }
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
  const [calendar, setCalendar] = useState<Kind | null>(null);
  const [error, setError] = useState("");
  const startInput = useRef<HTMLInputElement>(null);
  const endInput = useRef<HTMLInputElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const endButton = useRef<HTMLButtonElement>(null);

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
    if (calendar === "start")
      update({
        startDate: value,
        endDate:
          day.endDate > day.startDate && day.endDate >= value
            ? day.endDate
            : value,
      });
    else update({ endDate: value });

    focusAfterCalendar.current =
      calendar === "start" ? startInput.current : endInput.current;
    setCalendar(null);
  }
  function chooseTime(kind: Kind, time: string) {
    update(kind === "start" ? { startTime: time } : { endTime: time });

    if (kind === "start") {
      (day.startDate ? endInput : startButton).current?.focus();

      return;
    }

    if (!day.startDate) startButton.current?.focus();
    else if (!day.startTime) startInput.current?.focus();
    else if (
      !day.endDate ||
      `${day.endDate}T${time}` <= `${day.startDate}T${day.startTime}`
    )
      endButton.current?.focus();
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
        {(["start", "end"] as const).map((kind) => {
          const isStart = kind === "start";
          const date = isStart ? day.startDate : day.endDate;
          const time = isStart ? day.startTime : day.endTime;

          return (
            <section key={kind} className="schedule-part">
              <span className="schedule-label">
                {isStart ? "Start" : "End"} date
              </span>
              <Button
                ref={isStart ? startButton : endButton}
                className="schedule-date-button"
                variant="secondary"
                icon="calendar"
                aria-label={`${isStart ? "Start" : "End"} date: ${date ? dateLabel(date) : "Choose date"}`}
                aria-haspopup="dialog"
                disabled={!isStart && !day.startDate}
                onClick={() => setCalendar(kind)}
              >
                {date ? dateLabel(date) : "Choose date"}
              </Button>
              <FormField label={`${isStart ? "Start" : "End"} time`}>
                {(field) => (
                  <Input
                    {...field}
                    ref={isStart ? startInput : endInput}
                    type="time"
                    value={time}
                    onChange={(e) =>
                      update(
                        isStart
                          ? { startTime: e.currentTarget.value }
                          : { endTime: e.currentTarget.value },
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.currentTarget.value) {
                        e.preventDefault();
                        chooseTime(kind, e.currentTarget.value);
                      }
                    }}
                  />
                )}
              </FormField>
              <div
                className="schedule-presets"
                role="group"
                aria-label={`Quick ${kind} time`}
              >
                {(isStart
                  ? ["09:00", "15:00", "18:00", "22:00"]
                  : ["21:00", "23:00", "00:00", "01:00"]
                ).map((t) => (
                  <Button
                    key={t}
                    variant="secondary"
                    size="small"
                    aria-pressed={time === t}
                    onClick={() => chooseTime(kind, t)}
                  >
                    {formatClockTime(t)}
                  </Button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {!error &&
        day.startDate &&
        day.startTime &&
        day.endTime &&
        !durationLabel(day) && (
          <p role="status" className="schedule-error">
            Choose a later end time or change the end date.
          </p>
        )}
      <div className="schedule-extra">
        <FormField label="Guests (optional)">
          {(field) => (
            <Input
              {...field}
              type="number"
              min="1"
              max="2147483647"
              step="1"
              value={day.guestCount}
              onChange={(e) => update({ guestCount: e.currentTarget.value })}
            />
          )}
        </FormField>
        <FormField label="Day notes (optional)">
          {(field) => (
            <Textarea
              {...field}
              rows={2}
              maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
              value={day.notes}
              onChange={(e) => update({ notes: e.currentTarget.value })}
            />
          )}
        </FormField>
      </div>
      {error && (
        <p className="schedule-error" tabIndex={-1} role="alert">
          {error}
        </p>
      )}
      <div className="schedule-done">
        <span>{durationLabel(day) || "Philippine time (PHT)"}</span>
      </div>
      {calendar && (
        <Calendar
          kind={calendar}
          day={day}
          days={days}
          index={index}
          onSelect={selectDate}
          onClose={() => {
            focusAfterCalendar.current =
              calendar === "start" ? startButton.current : endButton.current;
            setCalendar(null);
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
              <small>
                {scheduleLabel(day)}
                {active !== index && durationLabel(day)
                  ? " · " + durationLabel(day)
                  : ""}
              </small>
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
