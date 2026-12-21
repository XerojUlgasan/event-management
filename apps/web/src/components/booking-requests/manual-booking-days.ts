import {
  eventDaySelectionRequired,
  hasEventDaySelection,
} from "@event-management/contracts/booking-draft";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { CreateBookingRequestInput } from "@event-management/contracts/booking-requests";
import type { PublicPackage } from "../../lib/data/catalog/packages";
import type { BookingDraftDay } from "../../lib/services/booking-requests/booking-draft";
import {
  dateError,
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";

export type ManualDay = BookingDraftDay;

export function newManualDay(item: PublicPackage | null = null): ManualDay {
  return {
    key: crypto.randomUUID(),
    date: "",
    guestCount: "",
    notes: "",
    package: item,
    venue: null,
    services: [],
  };
}

export function manualDayError(days: ManualDay[]): string {
  if (!days.length || days.length > maxInquiryDates)
    return "Add at least one event day.";

  const dates = days.map((day) => day.date);

  for (const [index, day] of days.entries()) {
    const date = dateError(
      day.date,
      index,
      dates,
      earliestSelectableEventDate(),
    );

    if (date) return `Day ${index + 1}: ${date}`;

    if (
      !hasEventDaySelection({
        packageId: day.package?.id,
        venueId: day.venue?.id,
        services: day.services,
      })
    )
      return `Day ${index + 1}: ${eventDaySelectionRequired}`;

    if (
      day.notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH ||
      day.notes.includes("\0")
    )
      return `Day ${index + 1}: check the day notes.`;

    if (
      day.services.some(
        ({ notes }) =>
          notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH ||
          notes.includes("\0"),
      )
    )
      return `Day ${index + 1}: check the service notes.`;

    if (
      day.guestCount &&
      (!/^\d+$/.test(day.guestCount) ||
        Number(day.guestCount) < 1 ||
        Number(day.guestCount) > 2147483647)
    )
      return `Day ${index + 1}: enter a valid guest count.`;

    if (
      new Set(day.services.map(({ service }) => service.id.toLowerCase()))
        .size !== day.services.length
    )
      return `Day ${index + 1}: choose each service once.`;

    if (
      day.services.some(
        ({ hours }) =>
          hours &&
          (!/^\d+$/.test(hours) ||
            Number(hours) < 1 ||
            Number(hours) > MAX_BOOKING_ADDON_HOURS),
      )
    )
      return `Day ${index + 1}: enter whole requested hours greater than zero.`;
  }

  return "";
}

export function manualDayPayload(
  day: ManualDay,
): CreateBookingRequestInput["requestedDays"][number] {
  return {
    date: day.date,
    guestCount: day.guestCount ? Number(day.guestCount) : null,
    packageId: day.package?.id ?? null,
    venueId: day.venue?.id ?? null,
    ...(day.notes.trim() ? { notes: day.notes.trim() } : {}),
    services: day.services.map(({ service, hours, notes }) => ({
      serviceId: service.id,
      ...(hours ? { requestedHours: Number(hours) } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    })),
  };
}
