const DAY_MS = 86_400_000;

function format(
  value: Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
) {
  // Some runtimes put a narrow space before AM and PM.
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone })
    .format(value)
    .replaceAll("\u202f", " ");
}

const calendarDate = (date: string) => new Date(`${date}T00:00:00Z`);

/** Saturday, February 13, 2027 */
export const longDate = (date: string) =>
  format(calendarDate(date), "UTC", { dateStyle: "full" });

/** February 13, 2027 */
export const shortDate = (date: string) =>
  format(calendarDate(date), "UTC", { dateStyle: "long" });

export const shortDateAt = (instant: string, timeZone: string) =>
  format(new Date(instant), timeZone, { dateStyle: "long" });

/** February 13 */
export const monthDay = (date: string) =>
  format(calendarDate(date), "UTC", { month: "long", day: "numeric" });

/** Saturday, February 13 */
export const weekdayDate = (date: string) =>
  format(calendarDate(date), "UTC", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

/** One date in full, a few dates listed, or the first and last of many. */
export function eventDates(dates: string[]) {
  const unique = [...new Set(dates)].sort();
  const [first] = unique;

  if (!first) return null;

  if (unique.length === 1) return longDate(first);

  if (unique.length <= 3)
    return new Intl.ListFormat("en-US").format(unique.map(shortDate));

  return `${shortDate(first)} to ${shortDate(unique.at(-1)!)} (${unique.length} days)`;
}

/** Turns "14:30" into 2:30 PM. */
export const clockTime = (time: string) =>
  format(new Date(`1970-01-01T${time}:00Z`), "UTC", { timeStyle: "short" });

/** 2:00 PM to 10:00 PM, naming the end date when it is another day. */
export function timeRange(
  startsAt: string | null,
  endsAt: string | null,
  timeZone: string,
) {
  if (!startsAt) return null;

  const start = new Date(startsAt);

  const time = (value: Date) => format(value, timeZone, { timeStyle: "short" });

  const day = (value: Date) =>
    format(value, timeZone, { month: "long", day: "numeric" });

  if (!endsAt) return time(start);

  const end = new Date(endsAt);
  const sameDay =
    end.getTime() - start.getTime() < DAY_MS && day(start) === day(end);

  return `${time(start)} to ${sameDay ? "" : `${day(end)}, `}${time(end)}`;
}

export const zoneLabel = (timeZone: string | null) =>
  timeZone && `(${timeZone})`;

export const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency }).format(
    minor / 100,
  );

export function guestRange(counts: (number | null)[]) {
  const known = counts.filter((count) => count !== null);

  if (!known.length) return null;

  const low = Math.min(...known);
  const high = Math.max(...known);

  return low === high ? `${low}` : `${low} to ${high}`;
}
