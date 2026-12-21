import { useEffect, useState } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { ActionLink, ListingCard } from "@event-management/ui";
import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";
import {
  organizerBookingHref,
  organizerPreparationHref,
} from "../../../../lib/navigation/salikha-routes";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import "../../../../styles/workspaces/organizer/schedule.css";

const shortDate = new Intl.DateTimeFormat("en-PH", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const fullDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "full",
  timeZone: "UTC",
});

const monthName = new Intl.DateTimeFormat("en-PH", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function ScheduleDate({ date }: { date: string }) {
  const civilDate = new Date(`${date}T00:00:00Z`);

  return (
    <time dateTime={date}>
      <span aria-hidden="true">{shortDate.format(civilDate)}</span>
      <span className="sr-only">{fullDate.format(civilDate)}</span>
    </time>
  );
}

function ScheduledTime({ day }: { day: OrganizerEventDay }) {
  const timeZone = day.timeZone ?? "Asia/Manila";
  const start = new Date(day.startsAt);
  const end = new Date(day.endsAt);
  const startDate = calendarDateInTimeZone(start, timeZone);
  const endDate = calendarDateInTimeZone(end, timeZone);
  const time = new Intl.DateTimeFormat("en-PH", {
    timeStyle: "short",
    timeZone,
  });

  return (
    <p className="organizer-schedule-time">
      <time dateTime={day.startsAt}>
        {startDate !== day.day && `${bookingDate(startDate)}, `}
        {time.format(start)}
      </time>
      {" – "}
      <time dateTime={day.endsAt}>
        {endDate !== startDate && `${bookingDate(endDate)}, `}
        {time.format(end)}
      </time>
      {" · "}
      {timeZone}
    </p>
  );
}

export function ScheduleAgenda({
  eventDays,
  month,
  selectedDate,
  workspaceHref,
}: {
  eventDays: OrganizerEventDay[];
  month: string;
  selectedDate: string;
  workspaceHref: string;
}) {
  const [now, setNow] = useState(Date.now);
  const groups = new Map<string, OrganizerEventDay[]>();
  let nextId: string | undefined;
  let nextStart = Infinity;
  let visibleCount = 0;

  // The endpoint orders the rows by civil date, then start time within the day.
  for (const day of eventDays) {
    const start = Date.parse(day.startsAt);

    if (start > now && start < nextStart) {
      nextStart = start;
      nextId = day.id;
    }

    if (selectedDate && selectedDate !== day.day) continue;

    const rows = groups.get(day.day);

    if (rows) rows.push(day);
    else groups.set(day.day, [day]);

    visibleCount += 1;
  }

  useEffect(() => {
    if (!Number.isFinite(nextStart)) return;

    // Cap the delay for months beyond the browser's maximum timeout.
    const timeout = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(0, nextStart - Date.now()), 2_147_483_647),
    );

    return () => clearTimeout(timeout);
  }, [nextStart, now]);

  const scope = selectedDate ? (
    <ScheduleDate date={selectedDate} />
  ) : (
    monthName.format(new Date(`${month}-01T00:00:00Z`))
  );

  return (
    <>
      <p
        className={visibleCount ? "sr-only" : "organizer-schedule-empty"}
        role="status"
      >
        {visibleCount === 0
          ? "No events scheduled for "
          : `${visibleCount} scheduled event ${visibleCount === 1 ? "day" : "days"} for `}
        {scope}.
      </p>
      {[...groups].map(([date, rows]) => (
        <div className="organizer-schedule-group" key={date}>
          {!selectedDate && (
            <h3 className="organizer-schedule-date">
              <ScheduleDate date={date} />
            </h3>
          )}
          <ul className="organizer-schedule-list" role="list">
            {rows.map((day) => {
              const isNext = day.id === nextId;
              const eventType = day.eventType?.trim() || "Event inquiry";
              const linkContext = ` for ${eventType} on ${bookingDate(date)}`;

              return (
                <li
                  key={day.id}
                  className="organizer-schedule-row"
                  data-next={isNext || undefined}
                >
                  <ListingCard
                    title={eventType}
                    titleAs={selectedDate ? "h3" : "h4"}
                    eyebrow={isNext ? "Next event" : undefined}
                    description={
                      day.contactName?.trim() || "Contact not recorded"
                    }
                    metadata={<ScheduledTime day={day} />}
                    actions={
                      <>
                        <ActionLink
                          href={organizerBookingHref(
                            workspaceHref,
                            day.inquiryId,
                            "booking",
                            day.id,
                          )}
                          className="organizer-schedule-inquiry"
                        >
                          Open inquiry
                          <span className="sr-only">{linkContext}</span>
                        </ActionLink>
                        {day.canPrepare && (
                          <ActionLink
                            href={organizerPreparationHref(
                              workspaceHref,
                              day.inquiryId,
                              day.id,
                            )}
                          >
                            Open timeline
                            <span className="sr-only">{linkContext}</span>
                          </ActionLink>
                        )}
                      </>
                    }
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}
