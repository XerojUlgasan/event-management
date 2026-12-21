import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { shiftCalendarDate } from "@event-management/contracts/calendar-date";
import { Button } from "../atoms/Button";
import { Icon } from "../atoms/Icon";
import { Input } from "../atoms/Input";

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

const dateLabel = (date: string) =>
  new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(civilDay(date));

export function DatePicker({
  date: controlledDate,
  defaultDate = "",
  today,
  name,
  label,
  onChange,
  presentation = "responsive",
  clearable = false,
  min = earliestDate,
  max = latestDate,
  error,
  triggerRef,
  triggerId,
}: {
  date?: string;
  defaultDate?: string;
  today: string;
  name?: string;
  label: string;
  onChange?: (date: string) => void;
  presentation?: "responsive" | "inline" | "disclosure";
  clearable?: boolean;
  min?: string;
  max?: string;
  error?: ReactNode;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  triggerId?: string;
}) {
  const [uncontrolledDate, setDate] = useState(defaultDate);
  const date = controlledDate ?? uncontrolledDate;
  const errorId = useId();
  const monthId = useId();
  const gridId = useId();
  const [dayCursor, setCursor] = useState("");
  const anchor = dayCursor || date || today;
  const cursor = anchor < min ? min : anchor > max ? max : anchor;
  const [expanded, setExpanded] = useState(false);
  const picker = useRef<HTMLFieldSetElement>(null);
  const currentDay = useRef<HTMLButtonElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);
  const toggle = triggerRef ?? disclosure;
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

  useEffect(() => {
    if (presentation !== "disclosure" || !expanded) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        !(event.target instanceof Node) ||
        !picker.current?.contains(event.target)
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      toggle.current?.focus();
    }

    // The trigger sits beside the popup, so a listener on the popup alone misses
    // Escape while the trigger keeps focus and lets the enclosing dialog close.
    document.addEventListener("keydown", closeOnEscape, true);

    return () => document.removeEventListener("keydown", closeOnEscape, true);
  }, [expanded, presentation, toggle]);

  function select(next: string) {
    setCursor(next);
    setDate(next);
    onChange?.(next);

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
    <fieldset
      ref={picker}
      className="ui-date-picker"
      data-presentation={presentation}
      aria-describedby={error ? errorId : undefined}
    >
      <legend>
        {label}
        {clearable && " (optional)"}
      </legend>
      {name && <Input variant="plain" name={name} type="hidden" value={date} />}
      {presentation !== "disclosure" && (
        <output className="ui-date-picker-value">{displayedDate}</output>
      )}
      {presentation !== "inline" && (
        <Button
          ref={toggle}
          id={triggerId}
          className={
            presentation === "responsive"
              ? "ui-date-picker-calendar-toggle"
              : undefined
          }
          variant="secondary"
          size="small"
          icon="calendar"
          aria-label={`${label}, ${displayedDate}`}
          aria-controls={gridId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          aria-expanded={expanded}
          onClick={() => {
            if (!expanded) setCursor("");

            setExpanded(!expanded);
          }}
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
      >
        <div className="ui-picker-choices">
          {shortcuts.map(({ offset, label }) => {
            const next = shiftCalendarDate(today, offset);

            return (
              <Button
                key={label}
                size="small"
                variant="secondary"
                aria-pressed={date === next}
                disabled={next < min || next > max}
                onClick={() => select(next)}
              >
                {label}
              </Button>
            );
          })}
        </div>
        <div
          id={presentation === "responsive" ? gridId : undefined}
          className="ui-date-picker-calendar"
          data-expanded={presentation !== "responsive" || expanded}
        >
          <div className="ui-date-picker-calendar-header">
            <Button
              variant="plain"
              size="icon"
              aria-label="Previous month"
              disabled={first.slice(0, 7) <= min.slice(0, 7)}
              onClick={() => moveMonth(-1)}
            >
              <Icon
                name="chevron"
                className="ui-date-picker-previous"
                size={16}
              />
            </Button>
            <strong id={monthId} aria-live="polite">
              {new Intl.DateTimeFormat("en-PH", {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              }).format(month)}
            </strong>
            <Button
              variant="plain"
              size="icon"
              aria-label="Next month"
              disabled={first.slice(0, 7) >= max.slice(0, 7)}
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

                      const key = shiftCalendarDate(first, day - 1);

                      return (
                        <td key={weekday} aria-selected={key === date}>
                          <Button
                            variant="plain"
                            tabIndex={key === cursor ? 0 : -1}
                            ref={key === cursor ? currentDay : undefined}
                            aria-label={new Intl.DateTimeFormat("en-PH", {
                              dateStyle: "full",
                              timeZone: "UTC",
                            }).format(civilDay(key))}
                            disabled={key < min || key > max}
                            aria-current={key === today ? "date" : undefined}
                            onClick={() => select(key)}
                            onKeyDown={(event) => {
                              const delta = dayOffsets[event.key];

                              if (delta === undefined) return;

                              event.preventDefault();
                              const next = shiftCalendarDate(key, delta);

                              if (next < min || next > max) return;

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
      {error && (
        <p id={errorId} className="ui-date-picker-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
