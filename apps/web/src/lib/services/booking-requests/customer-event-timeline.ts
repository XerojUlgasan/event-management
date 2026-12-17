import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingRequest } from "../../data/booking-requests/requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";

// A delayed time-save response must not undo a newer cancellation or edit.
export function latestCustomerEvent(
  current: BookingRequest,
  updated: BookingRequest,
) {
  const terminal = inquiryTerminalState(current);
  const nextTerminal = inquiryTerminalState(updated);

  if (current.updatedAt !== updated.updatedAt)
    return current.updatedAt > updated.updatedAt ? current : updated;

  return terminal && terminal !== nextTerminal && nextTerminal !== "cancelled"
    ? current
    : updated;
}

export const customerEventGroups = [
  { key: "today", label: "Today", description: "Events with a date today." },
  {
    key: "upcoming",
    label: "Upcoming",
    description: "Your next event dates, soonest first.",
  },
  {
    key: "changed",
    label: "Schedule changes",
    description: "Requests with no currently active event days.",
  },
  {
    key: "past",
    label: "Past dates",
    description: "Previous event dates, most recent first.",
  },
  {
    key: "closed",
    label: "Closed requests",
    description: "Closed, cancelled, and declined requests.",
  },
] as const;

type CustomerEventGroup = (typeof customerEventGroups)[number]["key"];

export function currentCustomerEventDays(item: BookingRequest) {
  return item.eventDays.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  );
}

export function customerEventPosition(item: BookingRequest, now = new Date()) {
  const today = calendarDateInTimeZone(now, item.timeZone);

  const dates = currentCustomerEventDays(item)
    .map((day) => day.date)
    .sort();

  const nextDate = dates.find((date) => date >= today);

  const date = nextDate ?? dates.at(-1) ?? null;
  const terminal = inquiryTerminalState(item);
  const group: CustomerEventGroup =
    terminal && terminal !== "confirmed"
      ? "closed"
      : !date
        ? "changed"
        : date === today
          ? "today"
          : date > today
            ? "upcoming"
            : "past";

  return { group, date, dayCount: dates.length };
}

export function groupCustomerEvents(items: BookingRequest[], now = new Date()) {
  const positioned = items.map((item) => ({
    item,
    ...customerEventPosition(item, now),
  }));

  return customerEventGroups.map((group) => ({
    ...group,
    events: positioned
      .filter((event) => event.group === group.key)
      .sort((a, b) => {
        if (group.key === "closed" || group.key === "changed")
          return b.item.createdAt.localeCompare(a.item.createdAt);

        const order = (a.date ?? "").localeCompare(b.date ?? "");

        return (
          (group.key === "past" ? -order : order) ||
          b.item.createdAt.localeCompare(a.item.createdAt)
        );
      }),
  }));
}

// Group by organizer identity because display names can match.
export function groupEventsByOrganizer(items: BookingRequest[]) {
  const groups = new Map<string, { name: string; items: BookingRequest[] }>();

  for (const item of items) {
    const key = `organizer:${item.organizerId}`;
    const group = groups.get(key) ?? {
      name: item.organizerName || "Organizer unavailable",
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }

  return [...groups.entries()].map(([key, group]) => ({ key, ...group }));
}
