import {
  restoreDraftDates,
  type DateSelection,
} from "../../utils/booking-requests/booking-dates";
import type { PublicService } from "../../data/catalog/services";

export type BookingAddon = {
  service: PublicService;
  hours: string;
  needsReview?: boolean;
  refreshed?: boolean;
};

import type { PublicPackage } from "../../data/catalog/packages";

const KEY = "clemora-booking-draft";

export type BookingDraftFields = DateSelection & {
  eventType: string;
  customEventType: string;
  contactName: string;
  phoneNumber: string;
  specialRequests: string;
};

export type BookingDraft = {
  item: PublicPackage;
  fields: BookingDraftFields;
  timeZone: string;
  addons?: BookingAddon[];
};

export function readBookingDraft(): BookingDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(KEY) || "null");

    return draft &&
      typeof draft.item?.id === "string" &&
      typeof draft.item?.updatedAt === "string" &&
      Number.isInteger(draft.item?.maxGuests) &&
      draft.fields &&
      typeof draft.fields === "object"
      ? { ...draft, fields: restoreDraftDates(draft.fields) }
      : null;
  } catch {
    return null;
  }
}

export function clearBookingDraft() {
  sessionStorage.removeItem(KEY);
}

export function saveBookingDraft(draft: BookingDraft) {
  sessionStorage.setItem(KEY, JSON.stringify(draft));
}
