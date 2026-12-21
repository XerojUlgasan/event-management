import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button, Icon } from "@event-management/ui";
import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";
import { ScheduleEventDialog } from "./ScheduleEventDialog";
import { eventTime, hourLabel, manila, monthDates } from "./schedule-time";

const palette = ["sage", "sky", "periwinkle", "honey", "rose"];

const hours = Array.from({ length: 25 }, (_, i) => hourLabel(i));

function useNextDay(days: OrganizerEventDay[]) {
  const [now, setNow] = useState(Date.now);
  let next: OrganizerEventDay | undefined;
  let start = Infinity;

  for (const day of days) {
    const time = Date.parse(day.startsAt);

    if (time > now && time < start) {
      next = day;
      start = time;
    }
  }

  useEffect(() => {
    if (!Number.isFinite(start)) return;

    // Cap the delay for months beyond the browser's maximum timeout.
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(0, start - Date.now()), 2147483647),
    );

    return () => clearTimeout(timer);
  }, [start, now]);

  return next?.id;
}

function groupDays(eventDays: OrganizerEventDay[]) {
  const groups = new Map<string, ReturnType<typeof makeEvent>[]>();
  // The endpoint orders the rows by civil date, then start time within the day.
  eventDays.forEach((day, index) => {
    const events = groups.get(day.day) ?? [];
    events.push(makeEvent(day, index));
    groups.set(day.day, events);
  });

  return groups;
}

function makeEvent(day: OrganizerEventDay, index: number) {
  return {
    day,
    ...eventTime(day),
    title: day.eventType?.trim() || "Event inquiry",
    index,
  };
}

export function ScheduleGrid({
  month,
  today,
  jump,
  eventDays,
  workspaceHref,
}: {
  month: string;
  today: string;
  jump?: { date: string };
  eventDays: OrganizerEventDay[];
  workspaceHref: string;
}) {
  const pan = useRef<HTMLDivElement>(null);
  const corner = useRef<HTMLDivElement>(null);

  const dates = useMemo(() => monthDates(month), [month]);

  const groups = useMemo(() => groupDays(eventDays), [eventDays]);

  const localTimes = eventDays.some(
    (day) => day.timeZone && day.timeZone !== manila,
  );

  const next = useNextDay(eventDays);
  const [selected, setSelected] = useState<{
    day: OrganizerEventDay;
    color: string;
  }>();

  const anchor = Math.max(
    0,
    eventDays.findIndex((day) => day.day >= today),
  );

  const nextIndex = eventDays.findIndex((day) => day.id === next);

  const [view, setView] = useState({ left: 0, width: 0, slot: 76 });
  const { left, width, slot } = view;
  const right = left + width;

  useLayoutEffect(() => {
    const grid = pan.current!;
    const rail = corner.current!;
    const date =
      jump?.date ?? (today.startsWith(month) ? today : eventDays[0].day);
    const first = groups.get(date)?.[0];
    let previous = 0;
    function measure() {
      const width = grid.clientWidth - rail.offsetWidth;

      if (width <= 0) return;

      const count = Math.max(
        4,
        Math.min(15, Math.floor(width / (width > 760 ? 62 : 51))),
      );
      const slot = Math.max(50, width / count);
      const start = first
        ? Math.max(0, Math.floor(first.start) - (count < 5 ? 0 : 1))
        : 8;
      const hour = previous ? grid.scrollLeft / previous : start;
      grid.style.setProperty("--slot", slot + "px");

      if (!previous) {
        const row = grid.querySelector<HTMLElement>(
          '[data-date="' + date + '"]',
        );

        if (row) grid.scrollTop = row.offsetTop - rail.offsetHeight;
      }

      grid.scrollLeft = hour * slot;
      previous = slot;
      setView({ width, slot, left: grid.scrollLeft });
    }
    measure();

    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    observer.observe(rail);

    return () => observer.disconnect();
  }, [jump, month, today, eventDays, groups]);

  useEffect(() => {
    if (jump) pan.current?.focus({ preventScroll: true });
  }, [jump]);

  function step(direction: number) {
    const distance = Math.max(2, Math.floor(width / slot) - 1) * slot;
    pan.current?.scrollBy({
      left: direction * distance,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  return (
    <>
      <div className="event-grid-board">
        <div
          ref={pan}
          className="event-grid-pan"
          role="region"
          tabIndex={0}
          aria-label="Event schedule by date and hour"
          onScroll={(e) => {
            const left = e.currentTarget.scrollLeft;
            setView((view) => (view.left === left ? view : { ...view, left }));
          }}
        >
          <div className="event-grid-canvas">
            <div className="event-grid-axis">
              <div className="event-grid-corner" ref={corner}>
                Date
              </div>
              <div className="event-grid-hours">
                {hours.map((hour, index) => (
                  <span key={index}>{hour}</span>
                ))}
              </div>
            </div>
            {dates.map(({ date, number, label, weekday, weekend }) => {
              const entries = groups.get(date);
              const current = today === date;

              return (
                <section
                  key={date}
                  data-date={date}
                  aria-label={label}
                  className={
                    "event-grid-day" +
                    (current ? " event-grid-current" : "") +
                    (weekend ? " event-grid-weekend" : "")
                  }
                >
                  <div
                    className="event-grid-date"
                    aria-current={current ? "date" : undefined}
                  >
                    <b>{number}</b>
                    <small>{current ? "Today" : weekday}</small>
                  </div>
                  <div className="event-grid-lanes">
                    {!entries && (
                      <span className="event-grid-blank">No events</span>
                    )}
                    {entries?.map((event) => {
                      const { day, title, start, end, index } = event;
                      const isNext = next === day.id;
                      // Next has its own highlight and does not consume a pastel.
                      const offset =
                        index -
                        anchor -
                        (nextIndex >= anchor && index > nextIndex ? 1 : 0);
                      const color =
                        "event-grid-" +
                        (isNext ? "sage" : palette.at(offset % palette.length));
                      const x = (start + 0.5) * slot;
                      const finish = (end + 0.5) * slot;
                      const visible =
                        Math.min(finish, right) - Math.max(x, left);
                      // Short events must remain reachable even when their full duration is narrower than a label.
                      const threshold = Math.min(
                        126,
                        (finish - x) * 0.65,
                        width * 0.45,
                      );
                      const after = width > 0 && x > right - threshold;
                      const before = width > 0 && finish < left + threshold;
                      const name = [
                        title,
                        label,
                        event.label,
                        localTimes ? (day.timeZone ?? manila) : null,
                        day.contactName,
                        isNext ? "Next event" : null,
                      ]
                        .filter(Boolean)
                        .join(", ");
                      function reveal() {
                        const grid = pan.current!;
                        grid.scrollLeft = Math.max(0, x - slot * 0.35);
                      }

                      return (
                        <div className="event-grid-lane" key={day.id}>
                          <Button
                            variant="plain"
                            className={
                              "event-grid-event " +
                              color +
                              (isNext ? " event-grid-upcoming" : "")
                            }
                            style={
                              {
                                "--start": start,
                                "--length": end - start,
                                "--visible": Math.max(0, visible - 7) + "px",
                                opacity: after || before ? 0 : 1,
                              } as CSSProperties
                            }
                            data-next={isNext || undefined}
                            data-short={finish - x < 112 || undefined}
                            data-late={start > 21 || undefined}
                            aria-haspopup="dialog"
                            aria-label={name}
                            title={name}
                            onFocus={(e) => {
                              if (
                                e.currentTarget.matches(":focus-visible") &&
                                (before || after)
                              )
                                reveal();
                            }}
                            onClick={() => setSelected({ day, color })}
                          >
                            <span className="event-grid-label">
                              <strong>
                                {title}
                                {isNext && (
                                  <span className="event-grid-marker">
                                    Next
                                  </span>
                                )}
                              </strong>
                              <time>
                                {event.label}
                                {localTimes
                                  ? " · " + (day.timeZone ?? manila)
                                  : ""}
                              </time>
                            </span>
                          </Button>
                          {(after || before) && (
                            <Button
                              variant="plain"
                              className={"event-grid-edge " + color}
                              tabIndex={-1}
                              aria-label={"Reveal " + name}
                              title={title + " · " + event.label}
                              style={{
                                left:
                                  (after ? right - 6 : left + 6) - slot * 0.5,
                                transform: after
                                  ? "translateX(-100%)"
                                  : undefined,
                              }}
                              onClick={(e) => {
                                reveal();
                                (
                                  e.currentTarget
                                    .previousElementSibling as HTMLButtonElement
                                ).focus({ preventScroll: true });
                              }}
                            >
                              {before && (
                                <Icon
                                  name="chevron"
                                  size={15}
                                  className="event-grid-prev"
                                />
                              )}
                              {hourLabel(start)}
                              {after && <Icon name="chevron" size={15} />}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>
      <div className="event-grid-footer">
        <div className="event-grid-meta">
          <Icon name="clock" size={15} />
          {localTimes ? "Event local time" : "Manila time"}
        </div>
        <div className="event-grid-nav-hours">
          <Button variant="plain" disabled={left < 1} onClick={() => step(-1)}>
            <Icon name="chevron" size={15} className="event-grid-prev" />
            Earlier hours
          </Button>
          <span className="event-grid-divider" />
          <Button
            variant="plain"
            disabled={right >= 25 * slot - 1}
            onClick={() => step(1)}
          >
            Later hours
            <Icon name="chevron" size={15} />
          </Button>
        </div>
      </div>
      {selected && (
        <ScheduleEventDialog
          day={selected.day}
          color={selected.color}
          workspaceHref={workspaceHref}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
}
