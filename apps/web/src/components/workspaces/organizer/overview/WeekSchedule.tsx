import { useId, useRef, useState } from "react";
import { Button, Icon } from "@event-management/ui";
import type {
  OrganizerEventDay,
  OrganizerWeek,
} from "@event-management/contracts/organizer-overview";
import { organizerPreparationHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { eventTime, hourLabel, manila } from "../operations/schedule-time";

type Props = {
  week: OrganizerWeek;
  workspaceHref: string;
  open: (day: OrganizerEventDay) => void;
};

const formats = {
  short: { month: "short", day: "numeric" },
  weekday: { weekday: "short" },
  month: { month: "long" },
  full: { dateStyle: "full" },
} as const;

export function dateLabel(date: string, style: keyof typeof formats = "short") {
  return formatEnPh(new Date(date + "T00:00:00Z"), {
    ...formats[style],
    timeZone: "UTC",
  });
}

function zone(day: OrganizerEventDay) {
  return day.timeZone && day.timeZone !== manila ? " · " + day.timeZone : "";
}

function ChecklistMeter({
  done,
  total,
}: NonNullable<OrganizerWeek["checklist"]>) {
  if (!total) return null;

  const segments = Math.min(12, total);
  const filled = (done / total) * segments;

  return (
    <span aria-hidden="true" className="home-meter">
      {Array.from({ length: segments }, (_, index) => {
        const fraction = Math.max(0, Math.min(1, filled - index));

        return (
          <i
            key={index}
            style={
              { "--progress": fraction * 100 + "%" } as React.CSSProperties
            }
          />
        );
      })}
    </span>
  );
}

export function NextEvent({
  event,
  week,
  workspaceHref,
  open,
}: Props & { event: OrganizerEventDay }) {
  const progress = week.checklist;
  const label =
    event.day === week.today
      ? "Today"
      : dateLabel(event.day, "weekday") + ", " + dateLabel(event.day);

  return (
    <article className="home-event" aria-label="Next event">
      <div className="home-feature">
        <img src="/images/wedding.jpg" alt="" fetchPriority="high" />
        <div className="home-when">
          <span>Next event</span>
          <time dateTime={event.startsAt}>
            {label} · {eventTime(event).label}
            {zone(event)}
          </time>
        </div>
        <div>
          <h2>{event.eventType?.trim() || "Scheduled event"}</h2>
          <p>
            <Icon name="person" size={16} />
            {event.contactName?.trim() || "Customer"}
          </p>
        </div>
        <Button
          variant="light"
          icon="info"
          aria-haspopup="dialog"
          onClick={() => open(event)}
        >
          Event details
        </Button>
      </div>
      {event.canPrepare && progress && (
        <a
          className="home-checklist"
          href={organizerPreparationHref(workspaceHref, event.inquiryId)}
        >
          <span>
            <Icon name="clipboard" size={16} />
            Checklist
          </span>
          <ChecklistMeter {...progress} />
          <strong>
            {progress.total
              ? progress.done + " of " + progress.total + " done"
              : "Add tasks"}
          </strong>
          <Icon name="chevron" size={15} />
        </a>
      )}
    </article>
  );
}

export function WeekSchedule({ week, workspaceHref, open }: Props) {
  const [selected, setSelected] = useState<string>();
  const first = useRef<HTMLButtonElement>(null);
  const status = useId();
  const { today, eventDays } = week;

  const dates = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + i);
    const key = date.toISOString().slice(0, 10);

    return {
      key,
      weekday: dateLabel(key, "weekday"),
      number: date.getUTCDate(),
      count: eventDays.filter((day) => day.day === key).length,
    };
  });

  const active = dates.find((item) => item.key === selected);

  const range = dateLabel(today) + " – " + dateLabel(dates[6]!.key);
  const label = active
    ? active.key === today
      ? "Today"
      : active.weekday + ", " + dateLabel(active.key)
    : range;

  return (
    <section className="home-card home-week">
      <header>
        <h2>Next 7 days</h2>
        <a className="home-link" href={workspaceHref + "/calendar"}>
          Schedule <Icon name="arrowUpRight" size={15} />
        </a>
      </header>
      {!eventDays.length ? (
        <div className="home-empty">
          <strong>No events scheduled</strong>
          <p>{range}</p>
        </div>
      ) : (
        <>
          <div className="home-range">
            <span role="status" id={status}>
              {active?.count === 0
                ? "No events on " + dateLabel(active.key)
                : label +
                  " · " +
                  (active?.count ?? eventDays.length) +
                  " scheduled"}
            </span>
            {active && (
              <Button
                variant="plain"
                onClick={() => {
                  setSelected(undefined);
                  first.current?.focus();
                }}
              >
                Clear date
              </Button>
            )}
          </div>
          <div
            className="home-days"
            role="group"
            aria-label="Focus on a scheduled day"
          >
            {dates.map(({ key, weekday, number, count }, i) => (
              <Button
                variant="plain"
                key={key}
                ref={i === 0 ? first : undefined}
                aria-label={
                  weekday + " " + dateLabel(key) + ", " + count + " scheduled"
                }
                aria-current={i === 0 ? "date" : undefined}
                aria-pressed={selected === key}
                onClick={() => setSelected(selected === key ? undefined : key)}
              >
                {weekday}
                <b>{number}</b>
                <span aria-hidden="true">
                  {Array.from({ length: Math.min(3, count) }, (_, n) => (
                    <i key={n} />
                  ))}
                </span>
              </Button>
            ))}
          </div>
          <ul aria-label="Events this week">
            {eventDays.map((day) => {
              const match = day.day === selected;

              return (
                <li key={day.id}>
                  <Button
                    variant="plain"
                    className="home-entry"
                    data-highlight={match}
                    aria-describedby={match ? status : undefined}
                    aria-haspopup="dialog"
                    onClick={() => open(day)}
                  >
                    <time dateTime={day.day}>
                      <b>{dateLabel(day.day)}</b>
                      {day.day === today
                        ? "Today"
                        : dateLabel(day.day, "weekday")}
                    </time>
                    <span className="home-copy">
                      <strong>
                        {day.eventType?.trim() || "Scheduled event"}
                      </strong>
                      <span>
                        {day.contactName?.trim() || "Customer"} ·{" "}
                        {hourLabel(eventTime(day).start)}
                        {zone(day)}
                      </span>
                    </span>
                    <Icon name="chevron" size={15} />
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
