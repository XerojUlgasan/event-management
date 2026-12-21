import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import {
  hasDayVenue,
  type InquiryDayCheckGroup,
} from "@event-management/contracts/inquiry-workflow";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";

function localParts(instant: Date, timeZone: string) {
  const parts = zonedPartValues(zonedFormat(timeZone, "second"), instant);

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    clock: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

// A valid instant can still describe a repeated local clock time. Find the timezone's
// offsets around the transition and reject a wall time with more than one instant.
function isAmbiguous(instant: Date, timeZone: string) {
  const local = localParts(instant, timeZone);
  const wall = Date.parse(`${local.date}T${local.clock}Z`);
  const offsets = new Set<number>();

  for (let hours = -48; hours <= 48; hours += 6) {
    const sample = new Date(instant.getTime() + hours * 3_600_000);
    const parts = localParts(sample, timeZone);
    offsets.add(
      Date.parse(`${parts.date}T${parts.clock}Z`) -
        Math.floor(sample.getTime() / 1000) * 1000,
    );
  }

  let matches = 0;

  for (const offset of offsets) {
    const candidate = localParts(new Date(wall - offset), timeZone);

    if (candidate.date === local.date && candidate.clock === local.clock)
      matches++;
  }

  return matches > 1;
}

export function requestedDayTimesError(
  date: string,
  startsAt: string | null,
  endsAt: string | null,
  timeZone: string,
) {
  const start = startsAt ? new Date(startsAt) : null;
  const end = endsAt ? new Date(endsAt) : null;

  if (start && end && !(end > start)) return "End must be after start";

  const startLocal = start ? localParts(start, timeZone) : null;
  const endLocal = end ? localParts(end, timeZone) : null;

  if (startLocal && startLocal.date !== date)
    return "Start must match the requested date in the booking time zone";

  if (endLocal && endLocal.date < date)
    return "End must be on or after the requested date";

  if (
    (start && isAmbiguous(start, timeZone)) ||
    (end && isAmbiguous(end, timeZone))
  )
    return "Choose an unambiguous local time outside the daylight-saving transition";

  return null;
}

export function submittedDayTimesError(
  days: readonly {
    date: string;
    startsAt?: string | null;
    endsAt?: string | null;
  }[],
  timeZone: string,
) {
  for (const { date, startsAt, endsAt } of days) {
    if (Boolean(startsAt) !== Boolean(endsAt))
      return "Start and end are required together";

    const invalid = requestedDayTimesError(
      date,
      startsAt ?? null,
      endsAt ?? null,
      timeZone,
    );

    if (invalid) return invalid;
  }

  return null;
}

export function requestedDayReadinessError(
  day: Pick<BookingEventDay, "date" | "startsAt" | "endsAt" | "venueId"> & {
    services: readonly unknown[];
  },
  timeZone: string,
  group: InquiryDayCheckGroup = "date_and_crew",
) {
  if (!day.startsAt) return "Enter the start time.";

  if (!day.endsAt) return "Enter the end time.";

  const invalidTimes = requestedDayTimesError(
    day.date,
    day.startsAt,
    day.endsAt,
    timeZone,
  );

  if (invalidTimes) return `${invalidTimes}.`;

  if (group === "venue_and_setup" && !hasDayVenue(day))
    return "Choose a venue.";

  if (group === "services" && !day.services.length) return "Choose a service.";

  return null;
}
