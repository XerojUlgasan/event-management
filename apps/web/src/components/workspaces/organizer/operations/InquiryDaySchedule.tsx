import { additionalGuests } from "@event-management/contracts/booking-day-choices";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import { localInput } from "../../../../lib/utils/event-days/event-day-time";
import { formatClockTime } from "../../../../lib/utils/formatting/dates";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";

export function planningDayTimes(
  day: Pick<BookingEventDay, "startsAt" | "endsAt">,
  zone: string,
) {
  const display = (value: string | null) => {
    if (!value) return null;

    const local = localInput(value, zone);

    return {
      clock: formatClockTime(local.slice(11)),
      date: local.slice(0, 10),
    };
  };

  return { start: display(day.startsAt), end: display(day.endsAt) };
}

export function InquiryDaySchedule({
  day,
  zone,
}: {
  day: BookingEventDay;
  zone: string;
}) {
  const { start, end } = planningDayTimes(day, zone);
  const nextDay =
    start &&
    end &&
    Date.parse(end.date) - Date.parse(start.date) === 86_400_000;

  const minutes =
    day.startsAt && day.endsAt
      ? Math.round((Date.parse(day.endsAt) - Date.parse(day.startsAt)) / 60_000)
      : 0;
  const duration =
    minutes > 0 &&
    [
      Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} hr` : "",
      minutes % 60 ? `${minutes % 60} min` : "",
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <dl className="planning-schedule-summary">
      <div>
        <dt>Starts</dt>
        <dd>{start?.clock ?? "Not set"}</dd>
        {start && <dd className="planning-muted">{bookingDate(start.date)}</dd>}
      </div>
      <div>
        <dt>Ends</dt>
        <dd>{end?.clock ?? "Not set"}</dd>
        {end && (
          <dd className="planning-muted">
            {bookingDate(end.date)}
            {nextDay ? (
              <span className="planning-next-day">
                Next day{duration && ` · ${duration}`}
              </span>
            ) : (
              duration && ` · ${duration}`
            )}
          </dd>
        )}
      </div>
      <div>
        <dt>Guests</dt>
        <dd>
          {day.guestCount === null
            ? "Not set"
            : `${day.guestCount.toLocaleString("en-PH")} guests`}
          {day.guestCount !== null && day.packageMaxGuests != null && (
            <>
              {" "}
              <span className="planning-guest-split planning-muted">
                {`(${day.packageMaxGuests} included + ${additionalGuests(day.guestCount, day.packageMaxGuests)} additional)`}
              </span>
            </>
          )}
        </dd>
      </div>
    </dl>
  );
}
