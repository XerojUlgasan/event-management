import { isOrganizerSlug } from "../organizers/branding";
import type { PublicService } from "../../data/catalog/services";

export type BookingAddon = {
  service: PublicService;
  hours: string;
  needsReview?: boolean;
  refreshed?: boolean;
};

import type { PublicPackage } from "../../data/catalog/packages";

function draftKey() {
  const [, slug, surface] = window.location.pathname.split("/");

  return slug && surface && isOrganizerSlug(slug)
    ? `clemora-booking-draft:${slug}`
    : "clemora-booking-draft";
}

export type BookingDraftFields = {
  eventType: string;
  customEventType: string;
  durationMode: "one_day" | "multi_day";
  dates: string[];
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
    const draft = JSON.parse(sessionStorage.getItem(draftKey()) || "null");

    return draft &&
      typeof draft.item?.id === "string" &&
      typeof draft.item?.updatedAt === "string" &&
      Number.isInteger(draft.item?.maxGuests) &&
      draft.fields &&
      typeof draft.fields === "object"
      ? (draft as BookingDraft)
      : null;
  } catch {
    return null;
  }
}

export function clearBookingDraft() {
  sessionStorage.removeItem(draftKey());
}

export function saveBookingDraft(draft: BookingDraft) {
  sessionStorage.setItem(draftKey(), JSON.stringify(draft));
}
