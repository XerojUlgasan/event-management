import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Button, Icon, MonthCalendar } from "@event-management/ui";
import { loadScheduleMonths } from "../../../../lib/services/booking-requests/organizer-schedule";
import {
  monthDay,
  monthName,
  moveMonth,
  scheduleEvent,
  addDays,
  type ScheduleEvent,
} from "./schedule-calendar";
import { useOperation } from "./use-operation";

type DateProps = {
  day: string;
  today: string;
  choose: (day: string) => void;
  organizerSlug: string;
  months: string[];
  events: ScheduleEvent[];
};

export function ArrowButton({
  name,
  back = false,
  disabled,
  onClick,
}: {
  name: string;
  back?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="plain"
      aria-label={name}
      title={name}
      className="tool"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={back ? "chevronLeft" : "chevron"} size={17} />
    </Button>
  );
}

function DatePicker({
  day,
  today,
  choose,
  close,
  organizerSlug,
  months,
  events,
}: DateProps & { close: (restore: boolean) => void }) {
  const [month, setMonth] = useState(day.slice(0, 7));
  const box = useRef<HTMLElement>(null);

  const missing = [moveMonth(month + "-01", -1).slice(0, 7), month].filter(
    (key) => !months.includes(key),
  );

  const loaded = missing.length === 0;

  const extra = useOperation(
    () =>
      loaded ? Promise.resolve([]) : loadScheduleMonths(organizerSlug, missing),
    organizerSlug + ":" + missing.join(","),
  );

  const counts: Record<string, number> = {};

  for (const event of [...events, ...(extra.data ?? []).map(scheduleEvent)]) {
    const first = month + "-01";

    for (
      let day = event.day < first ? first : event.day;
      day <= event.lastDay && day.startsWith(month);
      day = addDays(day, 1)
    ) {
      counts[day] = (counts[day] ?? 0) + 1;
    }
  }

  useLayoutEffect(() => {
    const element = box.current!;
    (
      element.querySelector<HTMLElement>("[aria-pressed=true]") ??
      element.querySelector<HTMLElement>(".ui-month-calendar-day")
    )?.focus({ preventScroll: true });

    const dismiss = (event: Event) => {
      if (!element.parentElement?.contains(event.target as Node)) close(false);
    };

    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);

    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [close]);

  const select = (value: string) => {
    choose(value);
    close(true);
  };

  return (
    <section
      ref={box}
      className="picker"
      aria-label="Jump to date"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <MonthCalendar
        month={month}
        today={today}
        counts={counts}
        selectedDate={day}
        onMonthChange={setMonth}
        countDisplay="populated"
        countLabel="scheduled event"
        onDateSelect={select}
      />
      <div className="picker-foot">
        {extra.error ? (
          <Button variant="plain" onClick={extra.reload}>
            Retry event counts
          </Button>
        ) : (
          <span>
            {!loaded && !extra.data
              ? "Loading events…"
              : "Dots mark event dates"}
          </span>
        )}
        <Button variant="plain" onClick={() => select(today)}>
          Today
        </Button>
      </div>
    </section>
  );
}

export function ScheduleDateTools({
  week,
  move,
  period,
  ...props
}: DateProps & {
  week: boolean;
  move: (by: number) => void;
  period: string[];
}) {
  const [open, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const close = useCallback((restore: boolean) => {
    toggle(false);

    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);

  const [from, to] = [period[0], period[6]];
  const label = week
    ? monthDay(from) +
      " – " +
      (from.slice(0, 7) === to.slice(0, 7)
        ? Number(to.slice(-2))
        : monthDay(to)) +
      ", " +
      to.slice(0, 4)
    : monthName(props.day);

  return (
    <div className="date-tools">
      <ArrowButton
        name={"Previous " + (week ? "week" : "month")}
        back
        onClick={() => move(-1)}
      />
      <ArrowButton
        name={"Next " + (week ? "week" : "month")}
        onClick={() => move(1)}
      />
      <div className="jump">
        <Button
          variant="plain"
          ref={trigger}
          className="date-range"
          aria-label={"Jump to date, " + label}
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          {label}
          <Icon name="chevron" size={15} />
        </Button>
        {open && <DatePicker {...props} close={close} />}
      </div>
      <Button
        variant="secondary"
        size="small"
        className="today"
        onClick={() => props.choose(props.today)}
      >
        Today
      </Button>
    </div>
  );
}
