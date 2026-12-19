import { zonedInstant } from "../../utils/event-days/event-day-time";
import {
  bookingDraftFieldsSchema,
  requestedDaySchema,
  requestedDayServiceSchema,
} from "@event-management/contracts/booking-draft";
import {
  formatPhilippineMobileStorage,
  philippineMobileValidationMessage,
} from "@event-management/contracts/philippine-mobile";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import {
  catalogCollections,
  type OrganizerCatalogCollection as StorefrontCollection,
} from "@event-management/contracts/organizer-catalog";
import type { OrganizerInquiryInput } from "@event-management/contracts/organizer-inquiry";
import type { StorefrontListing } from "../../data/salikha/storefront";
import {
  dateError,
  earliestSelectableEventDate,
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
  budget: MAX_EVENT_TYPE_LENGTH,
  details: MAX_SPECIAL_REQUESTS_LENGTH,
};

export type InquiryFields = {
  [Field in keyof typeof inquiryFieldLimits]: string;
} & { timeZone: string };

export type InquirySelection = { id: string; name: string; updatedAt?: string };

export type InquirySelections = {
  package?: InquirySelection;
  venue?: InquirySelection;
  services: (InquirySelection & { requestedHours?: string; notes?: string })[];
};

export type InquiryDay = {
  id: string;
  date: string;
  guestCount: string;
  startTime?: string;
  notes: string;
  selections: InquirySelections;
};

export type InquiryDraft = {
  fields: InquiryFields;
  days: InquiryDay[];
  attempt?: { submissionKey: string; customerId: string };
  rejection?: string;
  ownerId?: string | null;
  progress?: BookingProgress;
};

export type InquiryValidationErrors = Partial<Record<string, string>>;

export const inquiryCollections = ["packages", "venues", "services"] as const;

export type InquiryCollection = (typeof inquiryCollections)[number];

export type BookingStep = "choose" | "details" | "extras" | "review";

export type BookingProgress = {
  step: BookingStep;
  activeDayId?: string;
  primary: InquiryCollection | null;
  startingSelections: InquirySelections;
  multi: boolean;
};

export function validBookingProgress(progress: BookingProgress) {
  return (
    progress &&
    ["choose", "details", "extras", "review"].includes(progress.step) &&
    (progress.activeDayId === undefined ||
      typeof progress.activeDayId === "string") &&
    (progress.primary === null || isInquiryCollection(progress.primary)) &&
    typeof progress.multi === "boolean" &&
    progress.startingSelections &&
    Array.isArray(progress.startingSelections.services) &&
    progress.startingSelections.services.length <= MAX_BOOKING_ADDON_SERVICES &&
    [
      progress.startingSelections.package,
      progress.startingSelections.venue,
      ...progress.startingSelections.services,
    ].every(
      (item) =>
        item === undefined ||
        (typeof item?.id === "string" && typeof item.name === "string"),
    )
  );
}

export const inquiryGuestInputPattern = "[0-9]{0,4}";

export const inquiryGuestInput = new RegExp(`^${inquiryGuestInputPattern}$`);

export const inquiryLetterInput = /^(?:\p{L}\p{M}*| )*$/u;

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
): InquirySelections {
  const item = { id, name };

  if (collection === "packages") return { ...selections, package: item };

  if (collection === "venues") return { ...selections, venue: item };

  if (
    collection !== "services" ||
    selections.services.some((service) => service.id === id) ||
    selections.services.length >= MAX_BOOKING_ADDON_SERVICES
  )
    return selections;

  return { ...selections, services: [...selections.services, item] };
}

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
    ) ||
    !validSlug(organizerSlug)
  )
    return null;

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

const pathKey = (context: StorefrontIntent) =>
  `salikha.storefront-inquiry.path:${storefrontHref(context.organizerSlug, context.listing)}`;

const storageKey = ({
  organizerId,
  conversationId,
}: StorefrontInquiryContext) =>
  `salikha.storefront-inquiry.v4:${organizerId}${conversationId ? `:${conversationId}` : ""}`;

export function newInquiryDay(): InquiryDay {
  return {
    id: crypto.randomUUID(),
    date: "",
    guestCount: "",
    notes: "",
    selections: { services: [] },
  };
}

export function inquiryFieldErrors(
  fields: InquiryFields,
  days: InquiryDay[],
  { now = new Date(), multi = days.length > 1 } = {},
) {
  const dates = inquiryDateErrors(days, multi, now);
  const errors: InquiryValidationErrors = {
    ...dates,
    eventType: fieldTextError(
      fields.eventType,
      inquiryFieldLimits.eventType,
      "Enter an event type.",
    ),
    contactName: fieldTextError(
      fields.contactName,
      inquiryFieldLimits.contactName,
      "Enter a contact name.",
    ),
    phoneNumber: fieldTextError(
      fields.phoneNumber,
      inquiryFieldLimits.phoneNumber,
      "Enter a phone number.",
    ),
    budget: fieldTextError(fields.budget, inquiryFieldLimits.budget),
    details: fieldTextError(
      fields.details,
      inquiryFieldLimits.details,
      undefined,
      true,
    ),
  };

  for (const field of ["eventType", "contactName"] as const) {
    if (!errors[field] && !inquiryLetterInput.test(fields[field]))
      errors[field] = "Use letters and spaces only.";
  }

  if (!errors.phoneNumber)
    errors.phoneNumber =
      philippineMobileValidationMessage(
        normalizeBookingMobile(fields.phoneNumber),
      ) || undefined;

  const validTimeZone = bookingDraftFieldsSchema.shape.timeZone.safeParse(
    fields.timeZone,
  ).success;

  if (!validTimeZone)
    errors.timeZone = "Close and reopen the draft to refresh your time zone.";

  for (const day of days) {
    if (day.startTime && !dates[`date-${day.id}`] && validTimeZone) {
      try {
        zonedInstant(`${day.date}T${day.startTime}`, fields.timeZone);
      } catch (cause) {
        errors[`startTime-${day.id}`] =
          cause instanceof Error ? cause.message : "Check the start time.";
      }
    }

    if (
      day.guestCount &&
      (!inquiryGuestInput.test(day.guestCount) || Number(day.guestCount) < 1)
    )
      errors[`guestCount-${day.id}`] = "Enter a whole number from 1 to 9,999.";

    errors[`notes-${day.id}`] = fieldTextError(
      day.notes,
      MAX_SPECIAL_REQUESTS_LENGTH,
      undefined,
      true,
    );

    for (const [key, value] of Object.entries(
      inquirySelectionErrors(day.selections),
    ))
      errors[`${key}-${day.id}`] = value;
  }

  return Object.fromEntries(
    Object.entries(errors).filter(([, message]) => message),
  );
}

function fieldTextError(
  value: string,
  max: number,
  required?: string,
  multiline = false,
) {
  const checked = multiline ? value.replace(/[\t\n\r]/g, "") : value;

  if (/\p{Cc}/u.test(checked))
    return "Remove invalid characters from this field.";

  if (value.trim().length > max) return `Use ${max} characters or fewer.`;

  if (!value.trim()) return required;
}

function wholeNumberError(value: string | undefined, maximum: number) {
  if (
    value &&
    (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > maximum)
  )
    return `Enter a whole number from 1 to ${maximum}.`;
}

export function inquiryDateErrors(
  days: InquiryDay[],
  multi: boolean,
  now = new Date(),
) {
  const errors: InquiryValidationErrors = {};

  const dates = days.map(({ date }) => date);

  const count = dates.filter(Boolean).length;
  const earliest = earliestSelectableEventDate(now);

  if (days.length > maxInquiryDates)
    errors.days = `Choose at most ${maxInquiryDates} event days.`;
  else if (multi && count < 2)
    errors.days = "Choose at least two dates for a multi-day event.";
  else if (!multi && count !== 1)
    errors.days = "Choose one date for a one-day event.";

  days.forEach(({ id, date }, index) => {
    const error = dateError(date, index, dates, earliest);

    if (error) errors[`date-${id}`] = error;
  });

  return errors;
}

export function bookingTimeZone(saved?: string) {
  const valid = bookingDraftFieldsSchema.shape.timeZone.safeParse(saved);

  return valid.success && valid.data
    ? valid.data
    : Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Manila";
}

/** Keep invalid or overlong numbers available for correction instead of truncating them. */
export function normalizeBookingMobile(value: string) {
  const compact = value.replace(/[\s().-]/g, "");

  if (!/^(?:\+63)?\d*$/.test(compact)) return value;

  return compact.replace(/^(?:\+63|63|0)/, "");
}

export function inquirySelectionErrors({
  package: selectedPackage,
  venue,
  services,
}: InquirySelections) {
  const errors: InquiryValidationErrors = {};
  const ids = new Set<string>();

  if (services.length > MAX_BOOKING_ADDON_SERVICES)
    errors.services = `Choose at most ${MAX_BOOKING_ADDON_SERVICES} services.`;

  if (
    selectedPackage &&
    !requestedDaySchema.shape.packageId.safeParse(selectedPackage.id).success
  )
    errors.package = "Remove this package and choose it again.";

  if (venue && !requestedDaySchema.shape.venueId.safeParse(venue.id).success)
    errors.venue = "Remove this venue and choose it again.";

  for (const { id, requestedHours, notes } of services) {
    if (!requestedDayServiceSchema.shape.serviceId.safeParse(id).success)
      errors[`service-${id}`] = "Remove this service and choose it again.";
    else if (ids.has(id.toLowerCase()))
      errors[`service-${id}`] = "Choose each service only once per day.";

    ids.add(id.toLowerCase());

    const hoursError = wholeNumberError(
      requestedHours,
      MAX_BOOKING_ADDON_HOURS,
    );
    const notesError = fieldTextError(
      notes ?? "",
      MAX_SPECIAL_REQUESTS_LENGTH,
      undefined,
      true,
    );

    if (hoursError) errors[`requestedHours-${id}`] = hoursError;

    if (notesError) errors[`serviceNotes-${id}`] = notesError;
  }

  return errors;
}

export function inquiryPayload(
  { fields, days, attempt: savedAttempt }: InquiryDraft,
  attempt: NonNullable<InquiryDraft["attempt"]>,
): OrganizerInquiryInput {
  return {
    submissionKey: attempt.submissionKey,
    expectedCustomerId: attempt.customerId,
    eventType: fields.eventType.trim(),
    contactName: fields.contactName.trim(),
    phoneNumber: savedAttempt
      ? fields.phoneNumber.trim()
      : formatPhilippineMobileStorage(
          normalizeBookingMobile(fields.phoneNumber),
        ),
    timeZone: fields.timeZone,
    budget: fields.budget.trim() || undefined,
    notes: fields.details.trim() || undefined,
    requestedDays: days.map((day) => inquiryDayPayload(day, fields.timeZone)),
  };
}

export function inquiryDayPayload(
  { date, guestCount, notes, startTime, selections }: InquiryDay,
  timeZone: string,
): OrganizerInquiryInput["requestedDays"][number] {
  // Browser keys identify unsaved rows only. The server assigns event day IDs.
  return {
    date,
    guestCount: guestCount ? Number(guestCount) : null,
    ...(startTime
      ? { startsAt: zonedInstant(`${date}T${startTime}`, timeZone) }
      : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    packageId: selections.package?.id ?? null,
    venueId: selections.venue?.id ?? null,
    services: selections.services.map(
      ({ id: serviceId, requestedHours, notes }) => ({
        serviceId,
        ...(requestedHours ? { requestedHours: Number(requestedHours) } : {}),
        ...(notes?.trim() ? { notes: notes.trim() } : {}),
      }),
    ),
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

function readStoredDraft(
  key: string | null,
): { context: StorefrontInquiryContext; draft: InquiryDraft } | null {
  if (!key?.startsWith("salikha.storefront-inquiry.v4:")) return null;

  const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
  const { context, draft } = saved ?? {};

  if (
    !context ||
    typeof context.organizerId !== "string" ||
    typeof context.organizerName !== "string" ||
    !validSlug(context.organizerSlug) ||
    key !== storageKey(context) ||
    !draft?.fields ||
    (draft.ownerId != null && typeof draft.ownerId !== "string") ||
    (draft.progress !== undefined && !validBookingProgress(draft.progress)) ||
    !Object.keys(inquiryFieldLimits).every(
      (field) => typeof draft.fields[field] === "string",
    ) ||
    typeof draft.fields.timeZone !== "string" ||
    !Array.isArray(draft.days) ||
    !draft.days.length ||
    draft.days.length > maxInquiryDates
  )
    return null;

  const ids = new Set<string>();

  for (const day of draft.days) {
    if (
      !day ||
      typeof day.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        day.id,
      ) ||
      ids.has(day.id) ||
      typeof day.date !== "string" ||
      typeof day.guestCount !== "string" ||
      (day.startTime !== undefined && typeof day.startTime !== "string") ||
      typeof day.notes !== "string" ||
      !day.selections ||
      !Array.isArray(day.selections.services) ||
      day.selections.services.length > MAX_BOOKING_ADDON_SERVICES
    )
      return null;

    ids.add(day.id);

    if (
      day.selections.services.some(
        (item: unknown) => !item || typeof item !== "object",
      )
    )
      return null;

    for (const item of [
      day.selections.package,
      day.selections.venue,
      ...day.selections.services,
    ])
      if (
        item &&
        (typeof item.id !== "string" ||
          typeof item.name !== "string" ||
          item.custom !== undefined ||
          (item.requestedHours !== undefined &&
            typeof item.requestedHours !== "string") ||
          (item.notes !== undefined && typeof item.notes !== "string"))
      )
        return null;
  }

  if (
    draft.attempt &&
    (typeof draft.attempt.customerId !== "string" ||
      typeof draft.attempt.submissionKey !== "string")
  )
    return null;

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
    /* Storage can be disabled. */
  }
}
