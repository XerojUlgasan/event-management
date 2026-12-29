import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";
import { eventTime, manila, monthDates } from "./schedule-time";

const date = (day: string) => new Date(day + "T00:00:00Z");

export const addDays = (day: string, delta: number) =>
  new Date(date(day).getTime() + delta * 86400000).toISOString().slice(0, 10);

export const formatDay = (day: string, options: Intl.DateTimeFormatOptions) =>
  date(day).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

export const weekday = (day: string) => formatDay(day, { weekday: "short" });

export const monthDay = (day: string) =>
  formatDay(day, { month: "short", day: "numeric" });

export const fullDate = (day: string) => formatDay(day, { dateStyle: "full" });

export const monthName = (day: string) =>
  formatDay(day, { month: "long", year: "numeric" });

export const eventCount = (n: number) => n + " event" + (n === 1 ? "" : "s");

export function weekOf(day: string) {
  const first = addDays(day, -date(day).getUTCDay());

  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

export function moveMonth(day: string, by: number) {
  const first = date(day.slice(0, 7) + "-01");
  first.setUTCMonth(first.getUTCMonth() + by);

  return first.toISOString().slice(0, 10);
}

export function calendarPeriod(day: string, week: boolean) {
  const days = week
    ? weekOf(day)
    : monthDates(day.slice(0, 7)).map((d) => d.date);

  const first = weekOf(days[0])[0],
    last = weekOf(days[days.length - 1])[6];
  const months = [
    ...new Set([first.slice(0, 7), day.slice(0, 7), last.slice(0, 7)]),
  ];

  return { days, months };
}

export function duration(ms: number) {
  const mins = Math.round(ms / 60000);

  return [
    mins >= 60 ? Math.floor(mins / 60) + " hr" : "",
    mins % 60 ? (mins % 60) + " min" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const colors = ["sage", "blue", "gold", "lilac", "rose"];

export function scheduleEvent(day: OrganizerEventDay) {
  const time = eventTime(day);
  const zone = day.timeZone ?? manila;
  // Use the same hue for a booking across views, regardless of adjacent months.
  let hash = 0;

  for (const character of day.inquiryId)
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;

  return {
    ...day,
    ...time,
    eventType: day.eventType?.trim() || "Event inquiry",
    contactName: day.contactName?.trim() || "Contact not recorded",
    color: colors[hash % colors.length],
    zone,
    startMs: Date.parse(day.startsAt),
    endMs: Date.parse(day.endsAt),
    overnight: time.endDate !== day.day,
  };
}

export type ScheduleEvent = ReturnType<typeof scheduleEvent>;

export type ChooseDate = (
  date: string,
  event?: ScheduleEvent,
  source?: HTMLElement,
) => void;
