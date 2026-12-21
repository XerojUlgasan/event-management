import { useId, useState } from "react";
import { Button, FormField, Input } from "@event-management/ui";
import {
  InquiryDatePicker,
  shiftInquiryDate,
} from "../../../booking-requests/InquiryDatePicker";
import {
  formatClockTime,
  formatEnPh,
} from "../../../../lib/utils/formatting/dates";

type Clock = "start" | "end";

export type DaySchedule = {
  date: string;
  start: string;
  end: string;
  endDate: string;
};

const durations = [0, 2, 3, 4, 6];

const presets = ["09:00", "12:00", "15:00", "18:00", "21:00"];

const clockLabels = { start: "Start time", end: "End time" } as const;

export function scheduleEndDate(schedule: DaySchedule) {
  const { date, start, end, endDate } = schedule;

  return (
    endDate ||
    (date && start && end && end < start ? shiftInquiryDate(date, 1) : date)
  );
}

function calculateClock(value: string, hours: number) {
  const [hour, minute] = value.split(":").map(Number);
  const minutes = (hour * 60 + minute + hours * 60 + 1440) % 1440;

  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function InquiryDaySchedule({
  schedule,
  today,
  zone,
  move,
  disabled,
  onChange,
}: {
  schedule: DaySchedule;
  today: string;
  zone: string;
  move: boolean;
  disabled: boolean;
  onChange: (schedule: DaySchedule) => void;
}) {
  const panelId = useId();
  const [duration, setDuration] = useState(0);
  const [showEndDate, setShowEndDate] = useState(false);
  const [anchor, setAnchor] = useState<Clock>("start");
  const [lastEdited, setLastEdited] = useState<Clock>();
  const [lastUsed, setLastUsed] = useState<Clock>("start");
  const [quickTarget, setQuickTarget] = useState<Clock>();
  const endDate = scheduleEndDate(schedule);
  const calculated = anchor === "start" ? "end" : "start";

  function update(next: DaySchedule, fixed: Clock, hours: number) {
    setAnchor(fixed);

    if (hours && next[fixed]) {
      const other = fixed === "start" ? "end" : "start";
      next = {
        ...next,
        [other]: calculateClock(
          next[fixed],
          fixed === "start" ? hours : -hours,
        ),
        endDate: "",
      };
    }

    onChange(next);
  }

  function changeClock(field: Clock, value: string) {
    setLastEdited(field);
    setLastUsed(field);
    update({ ...schedule, [field]: value }, field, duration);
  }

  function changeDuration(hours: number) {
    setDuration(hours);
    setShowEndDate(false);
    const fixed =
      schedule.start && schedule.end
        ? (lastEdited ?? "start")
        : schedule.end
          ? "end"
          : "start";

    update(schedule, fixed, hours);
  }

  return (
    <fieldset disabled={disabled} className="planning-editor-section">
      <legend>Schedule</legend>
      <p className="inquiry-secondary">All times use {zone}.</p>
      <InquiryDatePicker
        compact
        name="date"
        label={move ? "Replacement date" : "Event date"}
        date={schedule.date}
        today={today}
        onChange={(date) => onChange({ ...schedule, date })}
      />
      <div className="planning-editor-row">
        <strong>Duration</strong>
        <Button
          variant="link"
          size="small"
          aria-expanded={!!quickTarget}
          aria-controls={quickTarget ? panelId : undefined}
          onClick={() => setQuickTarget(quickTarget ? undefined : lastUsed)}
        >
          Quick times
        </Button>
      </div>
      <div
        className="planning-editor-options"
        role="group"
        aria-label="Duration"
      >
        {durations.map((hours) => (
          <Button
            key={hours}
            size="small"
            variant="secondary"
            aria-pressed={duration === hours}
            onClick={() => changeDuration(hours)}
          >
            {hours ? `${hours} hr` : "Manual"}
          </Button>
        ))}
      </div>
      <div className="planning-editor-grid">
        {(["start", "end"] as const).map((field) => (
          <div key={field}>
            <FormField label={clockLabels[field]}>
              {(props) => (
                <Input
                  {...props}
                  name={field}
                  type="time"
                  required={move}
                  value={schedule[field]}
                  onFocus={() => setLastUsed(field)}
                  onChange={(event) =>
                    changeClock(field, event.currentTarget.value)
                  }
                />
              )}
            </FormField>
            {field === "end" &&
              duration === 0 &&
              schedule.date &&
              schedule.end &&
              endDate === schedule.date &&
              !showEndDate && (
                <Button
                  size="small"
                  variant="link"
                  onClick={() => setShowEndDate(true)}
                >
                  End on a later day
                </Button>
              )}
            {field === "end" &&
              schedule.end &&
              (showEndDate || endDate !== schedule.date) && (
                <InquiryDatePicker
                  key={schedule.date}
                  compact
                  name="endDate"
                  label="End date"
                  date={endDate}
                  min={schedule.date || undefined}
                  today={today}
                  onChange={(date) => {
                    setDuration(0);
                    setShowEndDate(false);
                    onChange({ ...schedule, endDate: date });
                  }}
                />
              )}
          </div>
        ))}
      </div>
      <p className="inquiry-secondary" role="status">
        {duration > 0 &&
          (schedule[anchor] && schedule[calculated]
            ? `${clockLabels[calculated]} updated to ${formatClockTime(schedule[calculated])}${
                calculated === "end" && endDate && endDate !== schedule.date
                  ? ` ${formatEnPh(new Date(`${endDate}T00:00:00Z`), { weekday: "long", timeZone: "UTC" })}`
                  : ""
              }.`
            : "Enter either time to calculate the other.")}
      </p>
      {quickTarget && (
        <section
          className="planning-quick-times"
          id={panelId}
          aria-label="Choose a quick time"
        >
          <div
            className="planning-editor-options"
            role="group"
            aria-label="Time field"
          >
            {(["start", "end"] as const).map((field) => (
              <Button
                key={field}
                size="small"
                variant="secondary"
                aria-pressed={quickTarget === field}
                onClick={() => {
                  setQuickTarget(field);
                  setLastUsed(field);
                }}
              >
                {clockLabels[field]}
              </Button>
            ))}
          </div>
          <div
            className="planning-editor-options"
            role="group"
            aria-label={`Quick ${quickTarget} time choices`}
          >
            {presets.map((time) => (
              <Button
                key={time}
                size="small"
                variant="secondary"
                aria-pressed={schedule[quickTarget] === time}
                onClick={() => changeClock(quickTarget, time)}
              >
                {formatClockTime(time)}
              </Button>
            ))}
          </div>
        </section>
      )}
    </fieldset>
  );
}
