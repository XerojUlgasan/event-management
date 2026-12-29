import { Fragment, type CSSProperties, type ReactNode } from "react";
import { Button, Icon } from "@event-management/ui";
import {
  addDays,
  daySegments,
  eventCount,
  fullDate,
  monthDay,
  monthName,
  weekday,
  weekOf,
  type ScheduleEvent,
  type ChooseDate,
} from "./schedule-calendar";
import { hourLabel, manila } from "./schedule-time";

type GridProps = {
  day: string;
  today: string;
  selected?: ScheduleEvent;
  choose: ChooseDate;
  phone: boolean;
  expanded: boolean;
  details: ReactNode;
  period: string[];
  events: ScheduleEvent[];
};

type Axis = { from: number; scale: number; ticks: number[] };

function DayRow({
  day,
  today,
  items,
  selected,
  next,
  active,
  choose,
  from,
  scale,
  ticks,
  phone,
  expanded,
  details,
}: Omit<GridProps, "period" | "events"> &
  Axis & {
    items: ReturnType<typeof daySegments>;
    next?: ScheduleEvent;
    active: boolean;
  }) {
  const labelFor = (e: ScheduleEvent, end: number) =>
    [
      e.eventType,
      fullDate(day),
      day !== e.day && "Continues from " + monthDay(e.day),
      day === e.day ? e.label : "12 AM – " + hourLabel(end),
      e.zone !== manila && e.zone,
      e.contactName,
      e === next && day === e.day ? "Next event" : null,
    ]
      .filter(Boolean)
      .join(", ");

  const current = day === today;
  const first = !current && day.endsWith("-01");

  return (
    <>
      <div
        className={
          "day-row" +
          (current ? " today-row" : "") +
          (active ? " chosen-day" : "")
        }
        data-date={day}
      >
        <Button
          variant="plain"
          className="day-name"
          aria-current={current ? "date" : undefined}
          aria-label={fullDate(day) + ", " + eventCount(items.length)}
          aria-pressed={active}
          onClick={(event) => choose(day, undefined, event.currentTarget)}
        >
          <span className="day-caption">
            {current ? "Today" : weekday(day)}
          </span>
          <strong>{first ? monthDay(day) : +day.slice(-2)}</strong>
        </Button>
        <div className="tracks">
          <div className="ticks" aria-hidden="true">
            {ticks.map((t) => (
              <i key={t} style={{ left: (t - from) * scale + "%" }} />
            ))}
          </div>
          {items.length ? (
            items.map(({ event: e, start, end }) => {
              const length = Math.max(0, end - start) * scale,
                left = (start - from) * scale;
              const continues = day > e.day;
              const carriesOver = day < e.lastDay;
              const isNext = e === next && !continues;
              const on = e.id === selected?.id;

              return (
                <div
                  className={
                    "slot " +
                    e.color +
                    (on ? " selected" : "") +
                    (left + length / 2 > 52 ? " late" : "")
                  }
                  key={e.id}
                  style={
                    {
                      "--start": left + "%",
                      "--length": length + "%",
                    } as CSSProperties
                  }
                >
                  <Button
                    variant="plain"
                    className="bar"
                    data-event={e.id}
                    data-next={isNext || undefined}
                    data-continues={continues || undefined}
                    data-continues-to-next-day={carriesOver || undefined}
                    aria-label={labelFor(e, end)}
                    title={labelFor(e, end)}
                    aria-controls={
                      phone && (!on || !active || !expanded)
                        ? undefined
                        : "schedule-details"
                    }
                    aria-pressed={on}
                    aria-expanded={phone ? on && active && expanded : undefined}
                    onClick={(event) => choose(day, e, event.currentTarget)}
                  >
                    <span className="bar-copy">
                      <span className="bar-title">
                        <strong>{e.eventType}</strong>
                        {isNext && <small>Next</small>}
                      </span>
                      <span className="bar-time">
                        {continues && <Icon name="arrow" size={13} />}
                        {hourLabel(start)} – {hourLabel(end)}
                        {carriesOver && <Icon name="arrow" size={13} />}
                      </span>
                    </span>
                  </Button>
                </div>
              );
            })
          ) : (
            <Button
              variant="plain"
              className="empty-slot"
              aria-label={"View " + fullDate(day) + ", no events"}
              onClick={(event) => choose(day, undefined, event.currentTarget)}
            >
              No events
            </Button>
          )}
        </div>
      </div>
      {phone && active && expanded && details}
    </>
  );
}

export function ScheduleWeek({
  all,
  showAll,
  period,
  selected,
  day,
  choose,
  phone,
  expanded,
  details,
  compact,
  events,
  today,
  next,
}: GridProps & {
  all: boolean;
  showAll: (value: boolean) => void;
  compact: boolean;
  next?: ScheduleEvent;
}) {
  const rows = period.map((date) => ({
    date,
    items: daySegments(events, date),
  }));

  const segments = rows.flatMap((row) => row.items);

  const from = all
    ? 0
    : Math.min(8, ...segments.map((e) => Math.floor(e.start / 2) * 2));

  const to = all
    ? 24
    : Math.max(20, ...segments.map((e) => Math.ceil(e.end / 2) * 2));

  const scale = 100 / (to - from);
  const step =
    compact || phone ? (to - from <= 12 ? 3 : 4) : to - from > 18 ? 3 : 2;

  const ticks = Array.from(
    { length: Math.floor((to - from) / step) + 1 },
    (_, i) => from + step * i,
  );

  if (ticks.at(-1) !== to) {
    if (to - ticks[ticks.length - 1] < step * 0.7) ticks.pop();

    ticks.push(to);
  }

  return (
    <section
      className={all ? "week all" : "week"}
      aria-label="Event schedule by date and hour"
    >
      <div className="axis">
        <span>Date</span>
        <div className="axis-inner">
          {ticks.map((t) => (
            <time key={t} style={{ left: (t - from) * scale + "%" }}>
              {hourLabel(t)}
            </time>
          ))}
        </div>
      </div>
      {rows.map(({ date: d, items }) => (
        <DayRow
          key={d}
          items={items}
          {...{
            today,
            next,
            selected,
            choose,
            from,
            scale,
            ticks,
            phone,
            expanded,
            details,
          }}
          day={d}
          active={day === d}
        />
      ))}
      <footer className="grid-foot">
        <span>
          <Icon name="clock" size={15} />
          {events.some((e) => e.zone !== manila)
            ? "Event local time"
            : "Manila time"}
        </span>
        <Button
          variant="plain"
          role="switch"
          aria-checked={all}
          className="switch"
          onClick={() => showAll(!all)}
        >
          <i />
          Show 24 hours
        </Button>
      </footer>
    </section>
  );
}

export function ScheduleMonth({
  day,
  today,
  selected,
  choose,
  phone,
  expanded,
  details,
  events,
  period,
}: GridProps) {
  const firstWeek = weekOf(period[0]);
  const length = Math.ceil((period.length + firstWeek.indexOf(period[0])) / 7);

  return (
    <section className="month" aria-label={"Calendar for " + monthName(day)}>
      <div className="month-days">
        {firstWeek.map((dt) => (
          <span key={dt}>{weekday(dt)}</span>
        ))}
      </div>
      {Array.from({ length }, (_, i) => {
        const row = weekOf(addDays(firstWeek[0], 7 * i));

        return (
          <Fragment key={i}>
            <div className="month-line">
              {row.map((dt) => {
                const entries = daySegments(events, dt);

                return (
                  <Button
                    key={dt}
                    variant="plain"
                    className={
                      "cell" +
                      (dt.slice(0, 7) !== day.slice(0, 7) ? " spill" : "")
                    }
                    aria-current={dt === today ? "date" : undefined}
                    aria-pressed={dt === day}
                    aria-label={
                      fullDate(dt) + ", " + eventCount(entries.length)
                    }
                    title={[
                      fullDate(dt),
                      ...entries.map(
                        ({ event: e }) =>
                          e.eventType +
                          " · " +
                          (e.day < dt
                            ? "Continues from " + monthDay(e.day) + " · "
                            : "") +
                          e.label,
                      ),
                    ].join("\n")}
                    onClick={(event) =>
                      choose(dt, undefined, event.currentTarget)
                    }
                  >
                    <span className="cell-head">
                      <strong>{+dt.slice(-2)}</strong>
                      {entries.length > 0 && <small>{entries.length}</small>}
                    </span>
                    <span className="cell-ink">
                      {entries.map(({ event: e, start, end }) => (
                        <span
                          key={e.id}
                          style={
                            {
                              "--offset": (start / 24) * 100 + "%",
                              "--size": ((end - start) / 24) * 100 + "%",
                            } as CSSProperties
                          }
                          className={
                            e.color +
                            " mini" +
                            (e === selected ? " chosen" : "")
                          }
                        >
                          <span>
                            {dt > e.day && "→ "}
                            {hourLabel(start)}
                            <em> · {e.eventType}</em>
                          </span>
                        </span>
                      ))}
                    </span>
                  </Button>
                );
              })}
            </div>
            {phone && row.includes(day) && expanded && details}
          </Fragment>
        );
      })}
      <footer className="grid-foot">
        <span>
          <Icon name="clock" size={15} />
          {events.some((e) => e.zone !== manila)
            ? "Event local time"
            : "Manila time"}
        </span>
        <span className="month-info">Select a date for details</span>
      </footer>
    </section>
  );
}
