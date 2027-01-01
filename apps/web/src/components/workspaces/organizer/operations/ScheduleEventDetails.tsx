import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BookingEventDay,
  BookingRequest,
} from "@event-management/contracts/booking-requests";
import { request } from "../../../../lib/http/request";
import { VenueArrangementSummary } from "../../../booking-requests/VenueArrangementFields";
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
  loadBooking,
}: {
  event: ScheduleEvent;
  workspaceHref: string;
  loadBooking: (id: string, refresh: boolean) => Promise<BookingRequest>;
}) {
  const [day, setDay] = useState<BookingEventDay | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const session = useRef(0);
  useEffect(() => {
    const clear = () => {
      session.current += 1;
      setDay(null);
      setError("Session changed. Retry to load venue details.");
    };

    window.addEventListener("clemora:session-check", clear);

    return () => window.removeEventListener("clemora:session-check", clear);
  }, []);
  useEffect(() => {
    let active = true;
    const generation = session.current;
    setDay(null);
    setError("");
    loadBooking(event.inquiryId, attempt > 0).then(
      (bookingRequest) => {
        if (!active || generation !== session.current) return;

        const match = bookingRequest.eventDays.find(
          (item) => item.id === event.id,
        );

        if (match) setDay(match);
        else setError("Unable to load venue details.");
      },
      () => {
        if (active && generation === session.current)
          setError("Unable to load venue details.");
      },
    );

    return () => {
      active = false;
    };
  }, [event.id, event.inquiryId, loadBooking, attempt]);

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
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button
            variant="secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry
          </Button>
        </div>
      )}
      {day && (
        <section>
          <h4>Venue</h4>
          {day.venueKind === "customer_provided" ||
          day.venueKind === "help_requested" ? (
            <VenueArrangementSummary
              kind={day.venueKind}
              customerVenue={day.customerVenue}
            />
          ) : (
            <p>
              {day.venueName ?? "No venue"}
              {day.venueName
                ? day.venueIsSeparate
                  ? " · Chosen separately"
                  : " · Included in package"
                : ""}
            </p>
          )}
        </section>
      )}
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
  organizerSlug,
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
  organizerSlug: string;
  events: ScheduleEvent[];
}) {
  const cache = useRef(new Map<string, Promise<BookingRequest>>());
  const [revision, setRevision] = useState(0);
  const lastEvents = useRef(events);
  const lastSlug = useRef(organizerSlug);

  if (lastEvents.current !== events || lastSlug.current !== organizerSlug) {
    cache.current.clear();
    lastEvents.current = events;
    lastSlug.current = organizerSlug;
  }

  useEffect(() => {
    const refresh = () => {
      cache.current.clear();
      setRevision((value) => value + 1);
    };

    const clearSession = () => {
      cache.current.clear();
    };

    window.addEventListener("focus", refresh);
    window.addEventListener("clemora:session-check", clearSession);

    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("clemora:session-check", clearSession);
      cache.current.clear();
    };
  }, []);

  const loadBooking = useCallback(
    (id: string, refresh: boolean) => {
      if (refresh) cache.current.delete(id);

      let promise = cache.current.get(id);

      if (!promise) {
        promise = request<{ bookingRequest: BookingRequest }>(
          `/organizer-operations/inquiries/${encodeURIComponent(id)}`,
          undefined,
          undefined,
          "GET",
          { "X-Organizer-Slug": organizerSlug },
        ).then(({ bookingRequest }) => bookingRequest);
        cache.current.set(id, promise);
        const pending = promise;
        void pending.catch(() => {
          if (cache.current.get(id) === pending) cache.current.delete(id);
        });
      }

      return promise;
    },
    [organizerSlug, revision],
  );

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
          <EventInfo
            key={selected.id}
            event={selected}
            workspaceHref={workspaceHref}
            loadBooking={loadBooking}
          />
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
