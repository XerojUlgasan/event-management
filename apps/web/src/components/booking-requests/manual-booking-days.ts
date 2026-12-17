import { MAX_BOOKING_ADDON_HOURS } from "@event-management/contracts/limits/booking-requests";
import type { PublicPackage } from "../../lib/data/catalog/packages";
import type { PublicService } from "../../lib/data/catalog/services";
import {
  dateError,
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";

export type ManualDay = {
  key: string;
  date: string;
  guestCount: string;
  package: PublicPackage | null;
  venue: { id: string; name: string } | null;
  services: { service: PublicService; hours: string }[];
};

export function newManualDay(item: PublicPackage | null = null): ManualDay {
  return {
    key: crypto.randomUUID(),
    date: "",
    guestCount: "",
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
