import { Button, Icon } from "@event-management/ui";
import {
  organizerBookingHref,
  organizerPreparationHref,
} from "../../../../lib/navigation/salikha-routes";
import {
  duration,
  formatDay,
  monthDay,
  occupies,
  type ChooseDate,
  type ScheduleEvent,
} from "./schedule-calendar";
import { ArrowButton } from "./ScheduleDateTools";
import { hourLabel, manila } from "./schedule-time";

function EventInfo({
  event,
  workspaceHref,
}: {
  event: ScheduleEvent;
  workspaceHref: string;
}) {
  const initials = event.contactName
    .split(/\s+/)
    .filter((_, i, a) => i === 0 || i === a.length - 1)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <div className="info">
      <div className="event-heading">
        <h3>{event.eventType}</h3>
      </div>
      <div className="contact">
        <span className="initials" aria-hidden="true">
          {initials}
        </span>
        <span>{event.contactName}</span>
      </div>
      <div className="date">
        <Icon name="calendar" size={17} />
        {event.date}
      </div>
      <div className="journey">
        <span>{hourLabel(event.start)}</span>
        <div>
          <i />
          <small>{duration(event.endMs - event.startMs)}</small>
          <i />
        </div>
        <span>{hourLabel(event.endHour)}</span>
      </div>
      <div className="zone">
        {event.overnight && <strong>Ends {monthDay(event.endDate)} · </strong>}
        {event.zone === manila ? "Manila time (UTC+8)" : event.zone}
      </div>
      <div className="actions">
        <a
          className="button button-primary"
          href={organizerBookingHref(
            workspaceHref,
            event.inquiryId,
            "booking",
            event.id,
          )}
        >
          Open inquiry <Icon name="arrowUpRight" size={16} />
        </a>
        {event.canPrepare && (
          <a
            className="button button-secondary"
            href={organizerPreparationHref(
              workspaceHref,
              event.inquiryId,
              event.id,
            )}
          >
            Open timeline
          </a>
        )}
      </div>
    </div>
  );
}

function RelatedEvents({
  day,
  selected,
  events,
  choose,
}: {
  day: string;
  selected: ScheduleEvent;
  events: ScheduleEvent[];
  choose: ChooseDate;
}) {
  const sameDay = events.filter((e) => occupies(e, day) && e !== selected);

  const following = events.find((e) => e.day > day);

  const others = sameDay.length ? sameDay : following ? [following] : [];

  if (!others.length) return null;

  return (
    <section className="also">
      <h3>{sameDay.length ? "Also on " + monthDay(day) : "Following event"}</h3>
      {others.map((e) => {
        const overlap =
          Math.min(e.endMs, selected.endMs) -
          Math.max(e.startMs, selected.startMs);

        return (
          <Button
            variant="plain"
            key={e.id}
            className={"other " + e.color}
            onClick={() => choose(sameDay.length ? day : e.day, e)}
          >
            <i />
            <span>
              <strong>{e.eventType}</strong>
              <small>
                {sameDay.length
                  ? e.label
                  : monthDay(e.day) + " · " + hourLabel(e.start)}
              </small>
              {overlap > 0 && <em>{duration(overlap)} overlap</em>}
            </span>
            <Icon name="chevron" size={16} />
          </Button>
        );
      })}
    </section>
  );
}

export function ScheduleEventDetails({
  day,
  selected,
  choose,
  entries,
  periodStart,
  phone,
  collapse,
  week,
  viewWeek,
  workspaceHref,
  events,
}: {
  day: string;
  selected?: ScheduleEvent;
  choose: ChooseDate;
  entries: ScheduleEvent[];
  periodStart: string;
  phone: boolean;
  collapse: () => void;
  week: boolean;
  viewWeek: () => void;
  workspaceHref: string;
  events: ScheduleEvent[];
}) {
  const i = selected ? entries.indexOf(selected) : -1;

  const earlier = selected
    ? entries[i - 1]
    : entries.filter((e) => e.day < day).at(-1);

  const later = selected ? entries[i + 1] : entries.find((e) => e.day > day);

  const jump = (event?: ScheduleEvent) => {
    if (event)
      choose(
        occupies(event, day)
          ? day
          : entries.includes(event) && event.day < periodStart
            ? periodStart
            : event.day,
        event,
      );
  };

  const next = events.find((e) => e.day > day);

  const last = events.filter((e) => e.day < day).at(-1);

  return (
    <aside
      id="schedule-details"
      className="details"
      aria-label="Schedule details"
    >
      <div className="detail-head">
        <h2 tabIndex={-1}>{selected ? "Event details" : "Day details"}</h2>
        <div className="stepper">
          {entries.length > 1 && (
            <>
              <ArrowButton
                name="Previous event"
                back
                disabled={!earlier}
                onClick={() => jump(earlier)}
              />
              <ArrowButton
                name="Next event"
                disabled={!later}
                onClick={() => jump(later)}
              />
            </>
          )}
          {phone && (
            <Button
              variant="plain"
              className="tool"
              aria-label="Collapse details"
              onClick={collapse}
            >
              <Icon name="close" size={17} />
            </Button>
          )}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {selected ? (
          <EventInfo event={selected} workspaceHref={workspaceHref} />
        ) : (
          <div className="free-day">
            <Icon name="calendar" size={26} />
            <h3>{monthDay(day)}</h3>
            <p>
              No events scheduled for {formatDay(day, { weekday: "long" })}.
            </p>
            {next ? (
              <Button
                size="small"
                variant="secondary"
                onClick={() => jump(next)}
              >
                Next event · {monthDay(next.day)}{" "}
                <Icon name="chevron" size={15} />
              </Button>
            ) : (
              last && (
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => jump(last)}
                >
                  <Icon name="chevronLeft" size={15} />
                  Last event · {monthDay(last.day)}
                </Button>
              )
            )}
          </div>
        )}
      </div>
      {selected && <RelatedEvents {...{ day, selected, events, choose }} />}
      {!week && (
        <Button className="day-link" variant="plain" onClick={viewWeek}>
          View week of {monthDay(day)} <Icon name="arrow" size={16} />
        </Button>
      )}
    </aside>
  );
}
