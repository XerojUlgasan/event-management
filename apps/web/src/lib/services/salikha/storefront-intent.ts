import { isValidPhoneNumber } from "@event-management/contracts/booking-draft";
import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_TIME_ZONE_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import {
  catalogCollections,
  type OrganizerCatalogCollection as StorefrontCollection,
} from "@event-management/contracts/organizer-catalog";
import type { StorefrontInquiryRequest } from "../../data/salikha/storefront";
import {
  dateError,
  earliestSelectableEventDate,
} from "../../utils/booking-requests/booking-dates";

type ListingIntent = { collection: StorefrontCollection; slug: string };

export type StorefrontIntent = {
  organizerSlug: string;
  listing?: ListingIntent;
};

export type StorefrontInquiryContext = StorefrontIntent & {
  organizerId: string;
  listingId?: string;
};

export const inquiryFieldLimits = {
  eventType: MAX_EVENT_TYPE_LENGTH,
  contactName: MAX_CONTACT_NAME_LENGTH,
  phoneNumber: MAX_PHONE_NUMBER_LENGTH,
  preferredLocation: MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  budget: MAX_EVENT_TYPE_LENGTH,
  details: MAX_SPECIAL_REQUESTS_LENGTH,
};

export type InquiryFields = {
  [Field in keyof typeof inquiryFieldLimits]: string;
} & {
  dates: string[];
  guestCount: string;
  timeZone: string;
};

export type InquiryDraft = {
  fields: InquiryFields;
  requestId: string;
  attemptedBy?: string;
};

export const maxInquiryDates = 366;
export const maxInquiryGuests = 2147483647;

function validSlug(value: string | null): value is string {
  return (
    !!value && value.length <= 200 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

export function parseStorefrontIntent(search: string): StorefrontIntent | null {
  const params = new URLSearchParams(search);
  const organizerSlug = params.get("storefront");
  const collection = params.get("collection");
  const listing = params.get("listing");

  if (
    ["storefront", "collection", "listing"].some(
      (key) => params.getAll(key).length > 1,
    )
  )
    return null;

  if (!validSlug(organizerSlug)) return null;

  if (collection === null && listing === null) return { organizerSlug };

  if (
    !collection ||
    !Object.hasOwn(catalogCollections, collection) ||
    !validSlug(listing)
  )
    return null;

  return {
    organizerSlug,
    listing: { collection: collection as StorefrontCollection, slug: listing },
  };
}

export function storefrontHref(organizerSlug: string, listing?: ListingIntent) {
  const base = `/o/${encodeURIComponent(organizerSlug)}`;

  return listing
    ? `${base}/${listing.collection}/${encodeURIComponent(listing.slug)}`
    : base;
}

export function storefrontIntentHref({
  organizerSlug,
  listing,
}: StorefrontIntent) {
  const params = new URLSearchParams({ storefront: organizerSlug });

  if (listing) {
    params.set("collection", listing.collection);
    params.set("listing", listing.slug);
  }

  return `/login?${params}`;
}

export function storefrontResumeHref({
  organizerSlug,
  listing,
}: StorefrontIntent) {
  return `${storefrontHref(organizerSlug, listing)}?inquiry=resume`;
}

function storageKey({ organizerSlug, listing }: StorefrontIntent) {
  return `salikha.storefront-inquiry.v1:${storefrontHref(organizerSlug, listing)}`;
}

export function inquiryFieldError(fields: InquiryFields, now = new Date()) {
  if (
    !fields.eventType.trim() ||
    !fields.contactName.trim() ||
    !fields.phoneNumber.trim()
  )
    return "Enter an event type, contact name, and phone number.";

  if (!isValidPhoneNumber(fields.phoneNumber))
    return "Enter a valid phone number.";

  for (const [key, max] of Object.entries(inquiryFieldLimits)) {
    const value = fields[key as keyof typeof inquiryFieldLimits];

    if (value.length > max)
      return "Shorten the inquiry details to fit the field limits.";

    if (value.includes("\0"))
      return "Remove invalid characters from your inquiry.";
  }

  const guests = Number(fields.guestCount);

  if (
    fields.guestCount &&
    (!Number.isInteger(guests) || guests < 1 || guests > maxInquiryGuests)
  )
    return "Enter a valid whole number of guests.";

  if (!fields.dates.length || fields.dates.length > maxInquiryDates)
    return `Choose between 1 and ${maxInquiryDates} event dates.`;

  const earliest = earliestSelectableEventDate(now);

  for (const [index, date] of fields.dates.entries()) {
    const error = dateError(date, index, fields.dates, earliest);

    if (error) return error;
  }

  return "";
}

export function inquiryPayload(
  context: StorefrontInquiryContext,
  { fields, requestId }: InquiryDraft,
): StorefrontInquiryRequest {
  return {
    requestId,
    eventType: fields.eventType.trim(),
    contactName: fields.contactName.trim(),
    phoneNumber: fields.phoneNumber.trim(),
    timeZone: fields.timeZone,
    requestedDays: [...fields.dates].sort().map((date) => ({ date })),
    preferredLocation: fields.preferredLocation.trim() || undefined,
    guestCount: fields.guestCount ? Number(fields.guestCount) : undefined,
    budget: fields.budget.trim() || undefined,
    details: fields.details.trim() || undefined,
    listing: context.listing,
  };
}

export function inquiryCanSend(role?: string) {
  return role === "customer";
}

export function saveStorefrontInquiryDraft(
  context: StorefrontInquiryContext,
  draft: InquiryDraft,
) {
  try {
    window.sessionStorage.setItem(
      storageKey(context),
      JSON.stringify({
        organizerId: context.organizerId,
        listingId: context.listingId,
        draft,
      }),
    );

    return true;
  } catch {
    return false;
  }
}

function validStoredFields(fields: InquiryFields | undefined) {
  return (
    fields &&
    Object.entries(inquiryFieldLimits).every(([key, limit]) => {
      const value = fields[key as keyof typeof inquiryFieldLimits];

      return typeof value === "string" && value.length <= limit;
    }) &&
    typeof fields.guestCount === "string" &&
    fields.guestCount.length <= 16 &&
    typeof fields.timeZone === "string" &&
    fields.timeZone.length > 0 &&
    fields.timeZone.length <= MAX_TIME_ZONE_LENGTH &&
    Array.isArray(fields.dates) &&
    fields.dates.length <= maxInquiryDates &&
    fields.dates.every(
      (date) =>
        typeof date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(`${date}T00:00:00Z`)),
    )
  );
}

export function readStorefrontInquiryDraft(
  context: StorefrontInquiryContext,
): InquiryDraft | null {
  try {
    const key = storageKey(context);
    const raw = window.sessionStorage.getItem(key);

    if (!raw) return null;

    const saved = JSON.parse(raw);

    if (
      saved?.organizerId !== context.organizerId ||
      saved?.listingId !== context.listingId ||
      typeof saved.draft?.requestId !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(saved.draft.requestId) ||
      (saved.draft.attemptedBy !== undefined &&
        typeof saved.draft.attemptedBy !== "string") ||
      !validStoredFields(saved.draft.fields)
    ) {
      clearStorefrontInquiryDraft(context);

      return null;
    }

    return saved.draft;
  } catch {
    return null;
  }
}

export function hasStorefrontInquiryDraft(intent: StorefrontIntent) {
  try {
    return window.sessionStorage.getItem(storageKey(intent)) !== null;
  } catch {
    return false;
  }
}

export function clearStorefrontInquiryDraft(intent: StorefrontIntent) {
  try {
    window.sessionStorage.removeItem(storageKey(intent));
  } catch {
    // Storage can be disabled.
  }
}
