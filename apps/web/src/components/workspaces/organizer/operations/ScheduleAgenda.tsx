import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { Button, Icon } from "@event-management/ui";
import { loadScheduleMonths } from "../../../../lib/services/booking-requests/organizer-schedule";
import { ScheduleDateTools } from "./ScheduleDateTools";
import { ScheduleEventDetails } from "./ScheduleEventDetails";
import { ScheduleMonth, ScheduleWeek } from "./ScheduleGrid";
import {
  addDays,
  calendarPeriod,
  eventCount,
  monthName,
  moveMonth,
  occupies,
  scheduleEvent,
  type ChooseDate,
  type ScheduleEvent,
} from "./schedule-calendar";
import { manila } from "./schedule-time";
import { useOperation } from "./use-operation";
import "../../../../styles/workspaces/organizer/schedule.css";

type Selection = { anchor: string; auto?: boolean; id?: string };

type Mode = "Week" | "Month";

function useNextEvent(events: ScheduleEvent[]) {
  const [now, setNow] = useState(Date.now);

  const next = events
    .filter((e) => e.startMs > now)
    .sort((a, b) => a.startMs - b.startMs)[0];

  const start = next?.startMs;
  useEffect(() => {
    if (start === undefined) return;

    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(0, start - Date.now()), 2147483647),
    );

    return () => clearTimeout(timer);
  }, [start, now]);

  return next;
}

export function ScheduleAgenda({
  organizerSlug,
  workspaceHref,
}: {
  organizerSlug: string;
  workspaceHref: string;
}) {
  const today = calendarDateInTimeZone(new Date(), manila);
  const [selection, setSelection] = useState<Selection>({
    anchor: today,
    auto: true,
  });
  const [mode, setMode] = useState<Mode>("Week");
  const [all, showAll] = useState(false);
  const [expanded, expand] = useState(false);
  const [width, setWidth] = useState(window.innerWidth);
  const section = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const focusOnLoad = useRef<"grid" | "details" | "scroll" | null>(null);
  const phone = width < 650,
    compact = width < 927;
  const week = mode === "Week";

  const { days: period, months } = useMemo(
    () => calendarPeriod(selection.anchor, week),
    [selection.anchor, week],
  );

  const { data, error, reload } = useOperation(
    () => loadScheduleMonths(organizerSlug, months),
    organizerSlug + ":" + months.join(","),
  );

  const select = (value: Selection, nextWeek = week) => {
    // A rapid return to the previous range must wait for its new request.
    const nextMonths = calendarPeriod(value.anchor, nextWeek).months;

    if (nextMonths.join(",") !== months.join(",")) reload();

    setSelection(value);
  };

  const events = useMemo(() => data?.map(scheduleEvent) ?? [], [data]);

  const entries = events.filter(
    (e) => e.day <= period[period.length - 1] && e.lastDay >= period[0],
  );

  const next = useNextEvent(entries);

  const onDay = entries.filter((e) => occupies(e, selection.anchor));

  const selected = selection.auto
    ? (next ?? entries[0])
    : (onDay.find((e) => e.id === selection.id) ??
      onDay.find((e) => e.startMs > Date.now()) ??
      onDay[0]);

  const day =
    selection.auto && selected
      ? selected.day < period[0]
        ? period[0]
        : selected.day
      : selection.anchor;

  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(([e]) => setWidth(e.contentRect.width));

    observer.observe(section.current!);

    return () => observer.disconnect();
  }, []);
  // A date change can replace the grid with a loading state. Wait for the target
  // to mount before moving keyboard focus or revealing inline details.
  useLayoutEffect(() => {
    if (!data || !focusOnLoad.current) return;

    const target = focusOnLoad.current;
    focusOnLoad.current = null;

    if (target === "grid") {
      const el = returnTo.current?.isConnected
        ? returnTo.current
        : (section.current?.querySelector<HTMLElement>(
            ".chosen-day .bar[aria-pressed=true],.cell[aria-pressed=true]",
          ) ??
          section.current?.querySelector<HTMLElement>(
            ".day-name[aria-pressed=true]",
          ));
      el?.focus({ preventScroll: true });
      el?.scrollIntoView?.({ block: "nearest" });

      return;
    }

    const aside =
      section.current?.querySelector<HTMLElement>("#schedule-details");

    if (phone && aside) {
      aside.scrollIntoView?.({ block: "nearest" });

      if (aside.getBoundingClientRect().top < 0)
        aside.scrollIntoView?.({ block: "start" });
    }

    if (target === "details")
      aside?.querySelector("h2")?.focus({ preventScroll: true });
  });

  const collapse = () => {
    focusOnLoad.current = "grid";
    expand(false);
  };

  const choose: ChooseDate = (date, event, source) => {
    if (
      phone &&
      expanded &&
      day === date &&
      source &&
      (!event || selected === event)
    ) {
      collapse();

      return;
    }

    if (source || date !== day) returnTo.current = source ?? null;

    if (document.activeElement?.closest("#schedule-details"))
      focusOnLoad.current = "details";
    else if (phone) focusOnLoad.current = "scroll";

    select({ anchor: date, id: event?.id });
    expand(true);
  };

  const move = (by: number) => {
    select({
      anchor: week ? addDays(period[0], by * 7) : moveMonth(day, by),
      auto: true,
    });
    expand(false);
  };

  const toggleMode = (value: Mode, focus = false) => {
    if (value === mode) return;

    if (focus) focusOnLoad.current = "grid";

    returnTo.current = null;
    select({ anchor: day, id: selected?.id }, value === "Week");
    setMode(value);
    expand(false);
  };

  const details = (
    <ScheduleEventDetails
      {...{
        day,
        selected,
        choose,
        entries,
        phone,
        collapse,
        week,
        workspaceHref,
        organizerSlug,
        events,
        periodStart: period[0],
      }}
      viewWeek={() => toggleMode("Week", true)}
    />
  );

  const grid = {
    period,
    selected,
    day,
    choose,
    phone,
    expanded,
    details,
    today,
    events: week ? entries : events,
  };

  return (
    <div
      className="organizer-schedule"
      ref={section}
      onKeyDown={(e) => {
        if (e.key === "Escape" && phone && expanded) collapse();
      }}
    >
      <header className="heading">
        <div>
          <h1>Schedule</h1>
          <span>
            {data
              ? eventCount(entries.length) + " this " + mode.toLowerCase()
              : ""}
          </span>
        </div>
        <div className="modes" role="group" aria-label="Calendar view">
          <Button
            variant="plain"
            aria-pressed={week}
            onClick={() => toggleMode("Week")}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M2 3v14M6 5h7M10 10h8M6 15h5" />
            </svg>
            Week
          </Button>
          <Button
            variant="plain"
            aria-pressed={!week}
            onClick={() => toggleMode("Month")}
          >
            <Icon name="calendar" size={15} />
            Month
          </Button>
        </div>
      </header>
      <div className="split">
        <div className="board">
          <ScheduleDateTools
            {...{
              day,
              today,
              week,
              choose,
              move,
              period,
              months,
              events,
              organizerSlug,
            }}
          />
          {data && !entries.length && (
            <div className="empty-period" role="status">
              No events scheduled for {week ? "this week" : monthName(day)}.
              <Button variant="plain" onClick={() => choose(today)}>
                Back to today
              </Button>
            </div>
          )}
          {error ? (
            <div role="alert" className="notice">
              {error}
              <Button variant="secondary" onClick={reload}>
                Try again
              </Button>
            </div>
          ) : !data ? (
            <div role="status" className="notice">
              Loading calendar…
            </div>
          ) : week ? (
            <ScheduleWeek {...grid} {...{ all, showAll, compact, next }} />
          ) : (
            <ScheduleMonth {...grid} />
          )}
        </div>
        {!phone && data && details}
      </div>
    </div>
  );
}
