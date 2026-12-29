import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";

export const manila = "Asia/Manila";

const clock = zonedFormat(manila, "minute");

const fullDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "full",
  timeZone: "UTC",
});

const weekday = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});

export function monthDates(month: string) {
  const first = new Date(month + "-01T00:00:00Z");
  const length = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();

  return Array.from({ length }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(index + 1);

    return {
      date: date.toISOString().slice(0, 10),
      number: index + 1,
      label: fullDate.format(date),
      weekday: weekday.format(date),
      weekend: date.getUTCDay() % 6 === 0,
    };
  });
}

export function hourLabel(hour: number) {
  const minutes = Math.round(hour * 60) % 60;

  return (
    (Math.floor(hour) % 12 || 12) +
    (minutes ? ":" + String(minutes).padStart(2, "0") : "") +
    (hour % 24 < 12 ? " AM" : " PM")
  );
}

function localTime(value: string, format: Intl.DateTimeFormat) {
  const { year, month, day, hour, minute } = zonedPartValues(
    format,
    new Date(value),
  );

  return {
    date: [year, month, day].join("-"),
    hour: Number(hour) + Number(minute) / 60,
  };
}

export function eventTime(day: OrganizerEventDay) {
  // The API groups by the civil date in the booking time zone.
  const zone = day.timeZone ?? manila;
  const format = zone === manila ? clock : zonedFormat(zone, "minute");
  const start = localTime(day.startsAt, format);
  const end = localTime(day.endsAt, format);
  const overnight = end.date !== start.date;
  const range = hourLabel(start.hour) + " – " + hourLabel(end.hour);
  const startDate = new Date(start.date + "T00:00:00Z");
  const endDate = new Date(end.date + "T00:00:00Z");
  const suffix =
    endDate.getTime() - startDate.getTime() === 86400000
      ? "next day"
      : fullDate.format(endDate);

  return {
    start: start.hour,
    end: overnight ? 24 : end.hour,
    endDate: end.date,
    endHour: end.hour,
    range,
    label: range + (overnight ? " · " + suffix : ""),
    date: fullDate.format(startDate),
  };
}
