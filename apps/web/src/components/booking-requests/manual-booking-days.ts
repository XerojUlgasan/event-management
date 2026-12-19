import {
  inquiryDayPayload,
  type InquiryDay,
} from "../../lib/services/salikha/storefront-intent";
import type { CreateBookingRequestInput } from "@event-management/contracts/booking-requests";
import type { PublicPackage } from "../../lib/data/catalog/packages";
import type { BookingDraftDay } from "../../lib/services/booking-requests/booking-draft";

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

export function toInquiryDay({
  key,
  package: pkg,
  venue,
  services,
  ...day
}: ManualDay): InquiryDay {
  return {
    ...day,
    id: key,
    selections: {
      package: pkg ?? undefined,
      venue: venue ?? undefined,
      services: services.map(({ service, hours, notes }) => ({
        ...service,
        requestedHours: hours,
        notes,
      })),
    },
  };
}

export function manualDayPayload(
  day: ManualDay,
  timeZone = "Asia/Manila",
): CreateBookingRequestInput["requestedDays"][number] {
  return inquiryDayPayload(toInquiryDay(day), timeZone);
}
