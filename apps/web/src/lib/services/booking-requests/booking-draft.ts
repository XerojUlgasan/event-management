import type { PublicPackage } from "../../data/catalog/packages";
import type { PublicService } from "../../data/catalog/services";

export type BookingAddon = {
  service: PublicService;
  hours: string;
  needsReview?: boolean;
  refreshed?: boolean;
};

export type BookingDraftDay = {
  key: string;
  date: string;
  guestCount: string;
  notes: string;
  package: PublicPackage | null;
  venue: { id: string; name: string } | null;
  services: { service: PublicService; hours: string; notes: string }[];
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
  days: BookingDraftDay[];
};

export type BookingDraft = {
  item: PublicPackage | null;
  fields: BookingDraftFields;
};

const KEY = "clemora-booking-draft-v2";

function validPackage(item: PublicPackage | null) {
  return (
    item === null ||
    (typeof item?.id === "string" &&
      typeof item.updatedAt === "string" &&
      Number.isInteger(item.maxGuests))
  );
}

function validFields(fields: BookingDraftFields | undefined) {
  if (
    !fields ||
    !Array.isArray(fields.days) ||
    fields.days.length < 1 ||
    fields.days.length > 366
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
    fields.attemptCustomerId !== undefined &&
    typeof fields.attemptCustomerId !== "string"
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
      (day.notes !== undefined && typeof day.notes !== "string") ||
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
        typeof hours === "string" &&
        (notes === undefined || typeof notes === "string"),
    );
  });
}

export function readBookingDraft(): BookingDraft | null {
  try {
    const draft = JSON.parse(
      sessionStorage.getItem(KEY) || "null",
    ) as BookingDraft | null;

    if (!draft || !validPackage(draft.item) || !validFields(draft.fields))
      return null;

    return {
      ...draft,
      fields: {
        ...draft.fields,
        days: draft.fields.days.map((day) => ({
          ...day,
          notes: day.notes ?? "",
          services: day.services.map((service) => ({
            ...service,
            notes: service.notes ?? "",
          })),
        })),
      },
    };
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
