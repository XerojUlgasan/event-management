import { useEffect, useId, useRef, useState } from "react";
import { Button, Icon, Input } from "@event-management/ui";
import { formatEnPh, formatEnPhDate } from "../../lib/utils/formatting/dates";
import "../../styles/booking-requests/inquiry-date-picker.css";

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

const civilDay = (date: string) => new Date(`${date}T00:00:00Z`);

const dateLabel = (date: string) => formatEnPhDate(civilDay(date), "UTC");

export function shiftInquiryDate(date: string, offset: number) {
  const next = civilDay(date);
  next.setUTCDate(next.getUTCDate() + offset);

  return next.toISOString().split("T")[0];
}

export function InquiryDatePicker({
  date,
  today,
  name,
  label,
  onChange,
  compact = false,
  min = earliestDate,
}: {
  date: string;
  today: string;
  name: string;
  label: string;
  onChange: (date: string) => void;
  compact?: boolean;
  min?: string;
}) {
  const monthId = useId();
  const gridId = useId();

  const [cursor, setCursor] = useState(() => {
    const initial = date || today;

    return initial < min ? min : initial;
  });

  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const currentDay = useRef<HTMLButtonElement>(null);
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

  function selectable(next: string) {
    return (
      /^\d{4}-\d{2}-\d{2}$/.test(next) && next >= min && next <= latestDate
    );
  }

  function select(next: string) {
    setCursor(next);
    onChange(next);

    if (compact && expanded) {
      setExpanded(false);
      toggle.current?.focus();
    }
  }

  function moveMonth(amount: number) {
    const next = civilDay(first);
    next.setUTCMonth(next.getUTCMonth() + amount);
    const target = next.toISOString().slice(0, 10);
    setCursor(
      date.startsWith(target.slice(0, 7)) ? date : target < min ? min : target,
    );
  }

  return (
    <fieldset className="inquiry-consultation-date" data-compact={compact}>
      <legend>{label}</legend>
      <Input variant="plain" name={name} type="hidden" value={date} />
      <output className="inquiry-consultation-date-value">
        {date ? dateLabel(date) : "Choose date"}
      </output>
      <Button
        className="inquiry-consultation-calendar-toggle"
        ref={toggle}
        variant="secondary"
        size="small"
        icon="calendar"
        aria-controls={gridId}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {date ? dateLabel(date) : "Choose date"}
        <Icon name="chevron" size={14} />
      </Button>
      <div className="inquiry-consultation-options">
        {shortcuts.map(({ offset, label }) => {
          const next = shiftInquiryDate(today, offset);

          return (
            <Button
              key={label}
              size="small"
              variant="secondary"
              disabled={!selectable(next)}
              aria-pressed={date === next}
              onClick={() => select(next)}
            >
              {label}
            </Button>
          );
        })}
      </div>
      <div
        id={gridId}
        className="inquiry-consultation-calendar"
        data-expanded={expanded}
      >
        <div className="inquiry-consultation-calendar-header">
          <Button
            variant="plain"
            size="icon"
            aria-label="Previous month"
            disabled={first.slice(0, 7) <= min.slice(0, 7)}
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

                    if (day < 1 || day > dayCount) return <td key={weekday} />;

                    const key = shiftInquiryDate(first, day - 1);

                    return (
                      <td key={weekday} aria-selected={key === date}>
                        <Button
                          variant="plain"
                          disabled={!selectable(key)}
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

                            if (!selectable(next)) return;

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
    </fieldset>
  );
}
