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
  const cancelsConfirmation =
    terminal === "confirmed" && updated.status === "cancelled";

  return current.updatedAt > updated.updatedAt ||
    (terminal &&
      terminal !== "closed" &&
      terminal !== nextTerminal &&
      !cancelsConfirmation) ||
    (terminal === "closed" &&
      current.updatedAt === updated.updatedAt &&
      !nextTerminal)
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
    description: "Confirmed bookings that have no scheduled days.",
  },
  {
    key: "undated",
    label: "Dates to arrange",
    description: "Requests without a preferred date yet.",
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
        ? terminal === "confirmed" && item.eventDays.length > 0
          ? "changed"
          : "undated"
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
        if (
          group.key === "closed" ||
          group.key === "undated" ||
          group.key === "changed"
        )
          return b.item.createdAt.localeCompare(a.item.createdAt);

        const order = (a.date ?? "").localeCompare(b.date ?? "");

        return (
          (group.key === "past" ? -order : order) ||
          b.item.createdAt.localeCompare(a.item.createdAt)
        );
      }),
  }));
}

// Names are not unique. Keep records without an organizer ID separate until
// the server can identify their business.
export function groupEventsByOrganizer(items: BookingRequest[]) {
  const groups = new Map<string, { name: string; items: BookingRequest[] }>();

  for (const item of items) {
    const key = item.organizerId
      ? `organizer:${item.organizerId}`
      : `request:${item.id}`;
    const group = groups.get(key) ?? {
      name: item.organizerName || "Organizer unavailable",
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }

  return [...groups.entries()].map(([key, group]) => ({ key, ...group }));
}
