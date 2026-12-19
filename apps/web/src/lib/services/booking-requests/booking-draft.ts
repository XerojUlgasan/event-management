import {
  validBookingProgress,
  type BookingProgress,
} from "../salikha/storefront-intent";
import type { PublicPackage } from "../../data/catalog/packages";
import type { PublicService } from "../../data/catalog/services";

export type BookingDraftDay = {
  key: string;
  date: string;
  guestCount: string;
  notes: string;
  startTime?: string;
  package: Pick<PublicPackage, "id" | "name" | "updatedAt"> | null;
  venue: { id: string; name: string } | null;
  services: {
    service: Pick<PublicService, "id" | "name" | "updatedAt">;
    hours: string;
    notes: string;
  }[];
};

export type BookingDraftFields = {
  eventType: string;
  customEventType: string;
  contactName: string;
  phoneNumber: string;
  specialRequests: string;
  budget: string;
  timeZone: string;
  submissionKey: string;
  attemptCustomerId?: string;
  ownerId?: string | null;
  days: BookingDraftDay[];
  progress?: BookingProgress;
};

export type BookingDraft = {
  item: PublicPackage | null;
  fields: BookingDraftFields;
};

const KEY = "clemora-booking-draft-v2";

function validPackage(item: BookingDraftDay["package"]) {
  return (
    item === null ||
    (typeof item?.id === "string" &&
      typeof item.updatedAt === "string" &&
      typeof item.name === "string")
  );
}

function validFields(fields: BookingDraftFields | undefined) {
  if (
    !fields ||
    !Array.isArray(fields.days) ||
    fields.days.length < 1 ||
    fields.days.length > 366 ||
    (fields.progress !== undefined && !validBookingProgress(fields.progress))
  )
    return false;

  if (
    ![
      fields.eventType,
      fields.customEventType,
      fields.contactName,
      fields.phoneNumber,
      fields.specialRequests,
      fields.budget,
      fields.timeZone,
      fields.submissionKey,
    ].every((value) => typeof value === "string")
  )
    return false;

  if (
    (fields.attemptCustomerId !== undefined &&
      typeof fields.attemptCustomerId !== "string") ||
    (fields.ownerId != null && typeof fields.ownerId !== "string")
  )
    return false;

  const ids = new Set<string>();

  return fields.days.every((day) => {
    if (
      !day ||
      typeof day.key !== "string" ||
      !day.key ||
      ids.has(day.key) ||
      typeof day.date !== "string" ||
      typeof day.guestCount !== "string" ||
      (day.startTime !== undefined && typeof day.startTime !== "string") ||
      typeof day.notes !== "string" ||
      !validPackage(day.package) ||
      !Array.isArray(day.services)
    )
      return false;

    ids.add(day.key);

    if (
      day.venue !== null &&
      (typeof day.venue?.id !== "string" || typeof day.venue.name !== "string")
    )
      return false;

    return day.services.every(
      ({ service, hours, notes }) =>
        typeof service?.id === "string" &&
        typeof service.name === "string" &&
        (service.updatedAt === undefined ||
          typeof service.updatedAt === "string") &&
        typeof hours === "string" &&
        typeof notes === "string",
    );
  });
}

function storageKey(conversationId?: string) {
  return conversationId ? `${KEY}:${conversationId}` : KEY;
}

export function readBookingDraft(conversationId?: string): BookingDraft | null {
  try {
    const draft = JSON.parse(
      sessionStorage.getItem(storageKey(conversationId)) || "null",
    ) as BookingDraft | null;

    if (
      !draft ||
      !validPackage(draft.item) ||
      (draft.item !== null && !Number.isInteger(draft.item.maxGuests)) ||
      !validFields(draft.fields)
    )
      return null;

    return draft;
  } catch {
    return null;
  }
}

export function clearBookingDraft(conversationId?: string) {
  sessionStorage.removeItem(storageKey(conversationId));
}

export function saveBookingDraft(draft: BookingDraft, conversationId?: string) {
  sessionStorage.setItem(storageKey(conversationId), JSON.stringify(draft));
}
