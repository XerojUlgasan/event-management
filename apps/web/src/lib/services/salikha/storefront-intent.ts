import { isValidPhoneNumber } from "@event-management/contracts/booking-draft";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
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
import type { OrganizerInquiryInput } from "@event-management/contracts/organizer-inquiry";
import type { StorefrontListing } from "../../data/salikha/storefront";
import {
  requestedDateErrors,
  requestedDateFields,
  maxInquiryDates,
} from "../../utils/booking-requests/booking-dates";

type ListingIntent = { collection: StorefrontCollection; slug: string };

export type StorefrontIntent = {
  organizerSlug: string;
  listing?: ListingIntent;
};

export type StorefrontInquiryContext = StorefrontIntent & {
  organizerId: string;
  organizerName: string;
  conversationId?: string;
};

export const inquiryFieldLimits = {
  eventType: MAX_EVENT_TYPE_LENGTH,
  contactName: MAX_CONTACT_NAME_LENGTH,
  phoneNumber: MAX_PHONE_NUMBER_LENGTH,
  datePreference: MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  venueDetails: MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  budget: MAX_EVENT_TYPE_LENGTH,
  details: MAX_SPECIAL_REQUESTS_LENGTH,
};

export type InquiryFields = {
  [Field in keyof typeof inquiryFieldLimits]: string;
} & {
  dates: string[];
  dateFlexible: boolean;
  venueMode: "" | "outside" | "need_venue";
  guestCount: string;
  timeZone: string;
};

export type InquirySelection = {
  id: string;
  name: string;
};

export type InquirySelections = {
  package?: InquirySelection;
  venue?: InquirySelection;
  services: (InquirySelection & {
    custom?: true;
    requestedHours?: string;
    notes?: string;
  })[];
};

export type InquiryDraft = {
  fields: InquiryFields;
  selections: InquirySelections;
  primary?: { collection: InquiryCollection; id: string } | null;
  attempt?: { submissionKey: string; customerId: string };
  editing?: "selections" | "details" | "extras";
  rejection?: string;
};

export const inquiryCollections = ["packages", "venues", "services"] as const;

export type InquiryCollection = (typeof inquiryCollections)[number];

export function isInquiryCollection(
  collection: string,
): collection is InquiryCollection {
  return inquiryCollections.some((value) => value === collection);
}

export function inquiryChoices(
  selections: InquirySelections,
  collection: InquiryCollection,
) {
  const single =
    collection === "packages" ? selections.package : selections.venue;

  return collection === "services"
    ? selections.services
    : single
      ? [single]
      : [];
}

export function selectInquiryListing(
  selections: InquirySelections,
  { collection, id, name }: StorefrontListing,
  replaceServiceId?: string,
): InquirySelections {
  const item = { id, name };

  if (collection === "packages") return { ...selections, package: item };

  if (collection === "venues") return { ...selections, venue: item };

  if (collection !== "services") return selections;

  const services =
    replaceServiceId && replaceServiceId !== id
      ? selections.services.filter((service) => service.id !== replaceServiceId)
      : selections.services;

  if (services.some((service) => service.id === id))
    return { ...selections, services };

  if (services.length >= MAX_BOOKING_ADDON_SERVICES) return selections;

  return { ...selections, services: [...services, item] };
}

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

function pathKey({ organizerSlug, listing }: StorefrontIntent) {
  return `salikha.storefront-inquiry.path:${storefrontHref(organizerSlug, listing)}`;
}

function storageKey({ organizerId, conversationId }: StorefrontInquiryContext) {
  const key = `salikha.storefront-inquiry.v3:${organizerId}`;

  return conversationId ? `${key}:${conversationId}` : key;
}

export type InquiryValidationErrors = Partial<Record<string, string>>;

export function inquiryFieldErrors(
  fields: InquiryFields,
  { venue }: InquirySelections,
  now = new Date(),
) {
  const errors: InquiryValidationErrors = {};

  if (!fields.eventType.trim()) errors.eventType = "Enter an event type.";

  if (!fields.contactName.trim()) errors.contactName = "Enter a contact name.";

  if (!isValidPhoneNumber(fields.phoneNumber))
    errors.phoneNumber = fields.phoneNumber.trim()
      ? "Enter a phone number with 7 to 15 digits."
      : "Enter a phone number.";

  for (const [key, max] of Object.entries(inquiryFieldLimits)) {
    if (
      (key === "datePreference" && !fields.dateFlexible) ||
      (key === "venueDetails" && (venue || !fields.venueMode))
    )
      continue;

    const value = fields[key as keyof typeof inquiryFieldLimits];

    if (value.trim().length > max)
      errors[key] = `Use ${max} characters or fewer.`;
    else if (value.includes("\0"))
      errors[key] = "Remove invalid characters from this field.";
  }

  const guests = Number(fields.guestCount);

  if (
    fields.guestCount &&
    (!Number.isInteger(guests) || guests < 1 || guests > maxInquiryGuests)
  )
    errors.guestCount = `Enter a whole number from 1 to ${maxInquiryGuests}.`;

  return { ...errors, ...requestedDateErrors(fields, now) };
}

export function inquirySelectionErrors({ services }: InquirySelections) {
  const errors: InquiryValidationErrors = {};

  const names = new Set(
    services
      .filter((item) => !item.custom)
      .map((item) => item.name.trim().toLowerCase()),
  );

  for (const { id, name, custom, requestedHours, notes } of services) {
    if (custom) {
      const key = name.trim().toLowerCase();

      if (!key || key.includes("\0") || key.length > MAX_EVENT_TYPE_LENGTH)
        errors[`customName-${id}`] = "Enter a service name.";
      else if (names.has(key))
        errors[`customName-${id}`] = "Request each service only once.";

      names.add(key);
    }

    if (
      notes &&
      (notes.includes("\0") ||
        notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH)
    )
      errors[`serviceNotes-${id}`] = "Check the service notes.";

    const hours = Number(requestedHours);

    if (
      requestedHours &&
      (!Number.isFinite(hours) ||
        hours <= 0 ||
        hours > MAX_BOOKING_ADDON_HOURS ||
        (!custom && !Number.isInteger(hours)))
    )
      errors[`requestedHours-${id}`] = custom
        ? `Enter hours greater than 0 and up to ${MAX_BOOKING_ADDON_HOURS}.`
        : `Enter a whole number from 1 to ${MAX_BOOKING_ADDON_HOURS}.`;
  }

  return errors;
}

export function inquiryPayload(
  { fields, selections }: InquiryDraft,
  attempt: NonNullable<InquiryDraft["attempt"]>,
): OrganizerInquiryInput {
  return {
    submissionKey: attempt.submissionKey,
    expectedCustomerId: attempt.customerId,
    eventType: fields.eventType.trim(),
    contactName: fields.contactName.trim(),
    phoneNumber: fields.phoneNumber.trim(),
    timeZone: fields.timeZone,
    ...requestedDateFields(fields),
    packageId: selections.package?.id,
    venueId: selections.venue?.id,
    services: selections.services.map(
      ({ id, custom, name, requestedHours, notes }) => ({
        ...(custom ? { customName: name.trim() } : { serviceId: id }),
        notes: notes?.trim() || undefined,
        requestedHours: requestedHours ? Number(requestedHours) : undefined,
      }),
    ),
    venueMode: selections.venue ? "catalog" : fields.venueMode || undefined,
    venueDetails:
      !selections.venue && fields.venueMode
        ? fields.venueDetails.trim() || undefined
        : undefined,
    guestCount: fields.guestCount ? Number(fields.guestCount) : undefined,
    budget: fields.budget.trim() || undefined,
    notes: fields.details.trim() || undefined,
  };
}

export function saveStorefrontInquiryDraft(
  context: StorefrontInquiryContext,
  draft: InquiryDraft,
) {
  try {
    const key = storageKey(context);
    window.sessionStorage.setItem(key, JSON.stringify({ context, draft }));

    if (!context.conversationId)
      window.sessionStorage.setItem(pathKey(context), key);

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
    typeof fields.dateFlexible === "boolean" &&
    ["", "outside", "need_venue"].includes(fields.venueMode) &&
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
        (date === "" ||
          (/^\d{4}-\d{2}-\d{2}$/.test(date) &&
            Number.isFinite(Date.parse(`${date}T00:00:00Z`)))),
    )
  );
}

function validSelection(item: InquirySelection | undefined) {
  return typeof item?.id === "string" && typeof item.name === "string";
}

function readStoredDraft(key: string | null): {
  context: StorefrontInquiryContext;
  draft: InquiryDraft;
} | null {
  if (!key?.startsWith("salikha.storefront-inquiry.v3:")) return null;

  const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
  const { draft, context } = saved ?? {};
  const selections = draft?.selections;

  if (
    typeof context?.organizerId !== "string" ||
    typeof context.organizerName !== "string" ||
    !validSlug(context.organizerSlug) ||
    (draft?.attempt &&
      (typeof draft.attempt.customerId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(draft.attempt.submissionKey))) ||
    !validStoredFields(draft?.fields) ||
    (selections?.package !== undefined &&
      !validSelection(selections.package)) ||
    (selections?.venue !== undefined && !validSelection(selections.venue)) ||
    !Array.isArray(selections?.services) ||
    selections.services.length > MAX_BOOKING_ADDON_SERVICES ||
    !selections.services.every(
      (service: InquirySelections["services"][number]) =>
        validSelection(service) &&
        (service.custom === undefined ||
          (service.custom === true &&
            service.name.length <= MAX_EVENT_TYPE_LENGTH)) &&
        (service.notes === undefined ||
          (typeof service.notes === "string" &&
            service.notes.length <= MAX_SPECIAL_REQUESTS_LENGTH)) &&
        (service.requestedHours === undefined ||
          (typeof service.requestedHours === "string" &&
            service.requestedHours.length <= 16)),
    ) ||
    key !== storageKey(context)
  )
    return null;

  if (
    draft.primary &&
    (!isInquiryCollection(draft.primary.collection) ||
      !inquiryChoices(selections, draft.primary.collection).some(
        ({ id }) => id === draft.primary.id,
      ))
  )
    delete draft.primary;

  if (
    draft.editing !== "selections" &&
    draft.editing !== "details" &&
    draft.editing !== "extras"
  )
    delete draft.editing;

  return saved;
}

export function readStorefrontInquiryDraft(
  intent: StorefrontIntent,
  current?: StorefrontInquiryContext,
) {
  try {
    if (current) return readStoredDraft(storageKey(current));

    const saved = readStoredDraft(
      window.sessionStorage.getItem(pathKey(intent)),
    );

    return saved &&
      !saved.context.conversationId &&
      saved.context.organizerSlug === intent.organizerSlug
      ? saved
      : null;
  } catch {
    return null;
  }
}

export function hasStorefrontInquiryDraft(intent: StorefrontIntent) {
  return readStorefrontInquiryDraft(intent) !== null;
}

export function clearStorefrontInquiryDraft(context: StorefrontInquiryContext) {
  try {
    window.sessionStorage.removeItem(storageKey(context));

    if (!context.conversationId)
      window.sessionStorage.removeItem(pathKey(context));
  } catch {
    // Storage can be disabled.
  }
}
