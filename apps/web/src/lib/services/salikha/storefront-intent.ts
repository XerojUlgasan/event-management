import type { PackageAddonChoice } from "@event-management/contracts/booking-day-choices";
import {
  isValidPhoneNumber,
  packageAddonChoiceSchema,
  packageAddonChoicesSchema,
} from "@event-management/contracts/booking-draft";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_VENUE_MINUTES,
} from "@event-management/contracts/limits/booking-requests";
import { MAX_PACKAGE_ADDONS } from "@event-management/contracts/limits/catalog";
import {
  catalogCollections,
  organizerCatalogItemSchema,
  type OrganizerCatalogCollection as StorefrontCollection,
} from "@event-management/contracts/organizer-catalog";
import type { OrganizerInquiryInput } from "@event-management/contracts/organizer-inquiry";
import { customerVenueSchema } from "@event-management/contracts/booking-requests";
import type { StorefrontListing } from "../../data/salikha/storefront";
import { LOGIN_PATH } from "../../navigation/login-continuation";
import {
  dateError,
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../utils/booking-requests/booking-dates";

/** All quantities are totals except the explicitly selected package add-ons. */
export type StorefrontEstimateChoices = { guestCount?: number } & (
  | {
      collection: "packages";
      packageAddons?: PackageAddonChoice[];
      venueKind?: "included" | "none";
      venueDefaulted?: boolean;
      venueId?: string | null;
      services?: {
        serviceId: string;
        requestedPax?: number;
        requestedHours?: number;
        addonQuantities?: PackageAddonChoice[];
      }[];
    }
  | {
      collection: "services";
      requestedPax?: number;
      requestedHours?: number;
      addonQuantities?: PackageAddonChoice[];
    }
  | { collection: "venues"; venueMinutes?: number }
);

type ListingIntent = { collection: StorefrontCollection; slug: string };

export type StorefrontIntent = {
  organizerSlug: string;
  listing?: ListingIntent;
  estimateChoices?: StorefrontEstimateChoices;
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

export type InquirySelection = {
  id: string;
  name: string;
  listing?: StorefrontListing;
};

const savedListingSchema = organizerCatalogItemSchema
  .pick({
    id: true,
    name: true,
    slug: true,
    collection: true,
    description: true,
    location: true,
    maxGuests: true,
    pricePesos: true,
    includedServiceIds: true,
    packageServices: true,
    durationMinutes: true,
    packageAddons: true,
    packageVenueId: true,
    packageVenueIds: true,
    serviceAddons: true,
    includedMinutes: true,
    overtimeRateMinor: true,
    rateUnit: true,
    pricingMode: true,
    pricing: true,
  })
  .partial()
  .required({ id: true, name: true, slug: true, collection: true });

export function inquiryListingChoice(
  listing: StorefrontListing,
): InquirySelection {
  const { imageUrl: _image, ...terms } = listing;

  return { id: listing.id, name: listing.name, listing: terms };
}

export type InquirySelections = {
  package?: InquirySelection;
  packageAddons?: PackageAddonChoice[];
  chooseVenue?: boolean;
  /** The current venue choice was supplied automatically by a package. */
  venueDefaulted?: boolean;
  venueHours?: string;
  venue?: InquirySelection;
  venueKind?:
    "included" | "separate" | "none" | "customer_provided" | "help_requested";
  customerVenue?: { name: string; address: string; instructions: string };
  services: (InquirySelection & {
    requestedHours?: string;
    requestedPax?: string;
    notes?: string;
    addonQuantities?: PackageAddonChoice[];
  })[];
};

export type InquiryDay = {
  id: string;
  date: string;
  guestCount: string;
  notes: string;
  selections: InquirySelections;
  startsAt?: string;
  endsAt?: string;
  schedule?: {
    startDate: string;
    startTime: string;
  };
};

export type InquiryDraft = {
  fields: InquiryFields;
  days: InquiryDay[];
  applyToAll?: boolean;
  /** Keeps retries of older frozen requests on their original payload format. */
  dayChoiceVersion?: 2;
  fromEstimate?: true;
  replacedChoices?: true;
  attempt?: { submissionKey: string; customerId: string };
  rejection?: string;
};

export type InquiryValidationErrors = Partial<Record<string, string>>;

export const inquiryCollections = ["packages", "venues", "services"] as const;

export type InquiryCollection = (typeof inquiryCollections)[number];

export const maxInquiryGuests = 2147483647;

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
  listing: StorefrontListing,
): InquirySelections {
  const { collection, id } = listing;
  const item = inquiryListingChoice(listing);

  if (collection === "packages") return { ...selections, package: item };

  if (collection === "venues")
    return {
      ...selections,
      venue: item,
      venueKind: "separate",
      venueDefaulted: undefined,
      customerVenue: undefined,
      venueHours: undefined,
    };

  if (
    collection !== "services" ||
    selections.services.some((service) => service.id === id) ||
    selections.services.length >= MAX_BOOKING_ADDON_SERVICES
  )
    return selections;

  return { ...selections, services: [...selections.services, item] };
}

function validEstimateChoices(
  value: unknown,
): value is StorefrontEstimateChoices {
  if (!value || typeof value !== "object" || !("collection" in value))
    return false;

  const validQuantity = (quantity: unknown, maximum: number, whole = true) =>
    quantity === undefined ||
    (typeof quantity === "number" &&
      Number.isFinite(quantity) &&
      quantity > 0 &&
      quantity <= maximum &&
      (!whole || Number.isInteger(quantity)));

  if (
    "guestCount" in value &&
    !validQuantity(value.guestCount, maxInquiryGuests)
  )
    return false;

  switch (value.collection) {
    case "packages":
      return (
        (!("venueKind" in value) ||
          value.venueKind === undefined ||
          value.venueKind === "none" ||
          value.venueKind === "included") &&
        (!("venueDefaulted" in value) ||
          value.venueDefaulted === undefined ||
          typeof value.venueDefaulted === "boolean") &&
        (!("venueId" in value) ||
          value.venueId === undefined ||
          value.venueId === null ||
          (typeof value.venueId === "string" && value.venueId.length > 0)) &&
        (!("venueKind" in value) ||
          value.venueKind !== "included" ||
          ("venueId" in value &&
            typeof value.venueId === "string" &&
            value.venueId.length > 0)) &&
        (!("venueKind" in value) ||
          value.venueKind !== "none" ||
          !("venueId" in value) ||
          value.venueId == null) &&
        (!("packageAddons" in value) ||
          value.packageAddons === undefined ||
          packageAddonChoicesSchema.safeParse(value.packageAddons).success) &&
        (!("services" in value) ||
          value.services === undefined ||
          (Array.isArray(value.services) &&
            value.services.length <= MAX_BOOKING_ADDON_SERVICES &&
            new Set(value.services.map((s) => s?.serviceId)).size ===
              value.services.length &&
            value.services.every(
              (s) =>
                s &&
                typeof s.serviceId === "string" &&
                s.serviceId.length > 0 &&
                validQuantity(s.requestedPax, maxInquiryGuests) &&
                validQuantity(
                  s.requestedHours,
                  MAX_BOOKING_ADDON_HOURS,
                  false,
                ) &&
                (s.addonQuantities === undefined ||
                  packageAddonChoicesSchema.safeParse(s.addonQuantities)
                    .success),
            )))
      );
    case "services":
      return (
        (!("requestedPax" in value) ||
          validQuantity(value.requestedPax, maxInquiryGuests)) &&
        (!("requestedHours" in value) ||
          validQuantity(
            value.requestedHours,
            MAX_BOOKING_ADDON_HOURS,
            false,
          )) &&
        (!("addonQuantities" in value) ||
          value.addonQuantities === undefined ||
          packageAddonChoicesSchema.safeParse(value.addonQuantities).success)
      );
    case "venues":
      return (
        !("venueMinutes" in value) ||
        validQuantity(value.venueMinutes, MAX_VENUE_MINUTES)
      );
    default:
      return false;
  }
}

export function readCatalogEstimate(
  raw: string | null,
  listing: Pick<StorefrontListing, "collection" | "id">,
): StorefrontEstimateChoices | undefined {
  if (!raw || raw.length > 10_000) return;

  try {
    const data = JSON.parse(raw);

    if (
      data?.listingId === listing.id &&
      validEstimateChoices(data.choices) &&
      data.choices.collection === listing.collection
    )
      return data.choices;
  } catch {
    // Invalid or stale handoffs open the ordinary inquiry.
  }
}

export function catalogInquiryHref(
  listing: { id: string; slug: string },
  choices?: StorefrontEstimateChoices,
) {
  const params = new URLSearchParams({
    catalogId: listing.id,
    inquiry: "start",
  });

  if (choices)
    params.set("estimate", JSON.stringify({ listingId: listing.id, choices }));

  return `/packages/${encodeURIComponent(listing.slug)}?${params}`;
}

export function applyStorefrontEstimate(
  day: InquiryDay,
  listing: StorefrontListing,
  estimate: StorefrontEstimateChoices,
): InquiryDay {
  if (
    !validEstimateChoices(estimate) ||
    listing.collection !== estimate.collection
  )
    return day;

  const guestCount = estimate.guestCount;
  const next: InquiryDay = {
    ...day,
    guestCount:
      estimate.collection === "packages"
        ? ((guestCount ?? listing.maxGuests)?.toString() ?? "")
        : guestCount === undefined
          ? day.guestCount
          : String(guestCount),
    endsAt: undefined,
    selections: selectInquiryListing(day.selections, listing),
  };

  switch (estimate.collection) {
    case "packages": {
      const venueIds =
        (listing as StorefrontListing & { packageVenueIds?: string[] })
          .packageVenueIds ??
        (listing.packageVenueId ? [listing.packageVenueId] : []);
      const includedVenue =
        estimate.venueKind === "included" &&
        estimate.venueId &&
        venueIds.includes(estimate.venueId)
          ? estimate.venueId
          : undefined;
      const previous = day.selections;
      const privateChoice =
        previous.venueKind === "customer_provided" ||
        previous.venueKind === "help_requested";
      const catalogChoice =
        privateChoice || previous.venueDefaulted ? undefined : previous.venue;
      const neutralChoice =
        !privateChoice &&
        !catalogChoice &&
        !previous.venueDefaulted &&
        previous.venueKind === "none";
      const catalogKind =
        catalogChoice && venueIds.includes(catalogChoice.id)
          ? "included"
          : "separate";
      next.selections = {
        package: { id: listing.id, name: listing.name },
        customerVenue: privateChoice ? previous.customerVenue : undefined,
        venueDefaulted:
          !privateChoice && !catalogChoice && !neutralChoice &&
          (includedVenue || estimate.venueKind === "none") &&
          estimate.venueDefaulted
            ? true
            : undefined,
        venueKind: privateChoice
          ? previous.venueKind
          : catalogChoice
            ? catalogKind
            : neutralChoice || estimate.venueKind === "none"
              ? "none"
              : includedVenue
                ? "included"
                : undefined,
        venue:
          catalogChoice ??
          (!privateChoice && !neutralChoice && includedVenue
            ? { id: includedVenue, name: "Included venue" }
            : undefined),
        chooseVenue:
          catalogChoice && catalogKind === "separate" ? true : undefined,
        venueHours:
          catalogChoice && catalogKind === "separate"
            ? previous.venueHours
            : undefined,
        services: (estimate.services ?? []).flatMap((service) => {
          const row = listing.packageServices?.find(
            (entry) => entry.serviceId === service.serviceId,
          );

          if (!row) return [];

          const existing = day.selections.services.find(
            (entry) => entry.id === service.serviceId,
          );

          return [
            {
              ...existing,
              id: row.serviceId,
              name: row.name,
              requestedPax: service.requestedPax?.toString(),
              requestedHours: service.requestedHours?.toString(),
              addonQuantities:
                service.addonQuantities ?? existing?.addonQuantities,
            },
          ];
        }),
        packageAddons: (estimate.packageAddons ?? []).filter(
          ({ addonId }) =>
            !listing.packageAddons ||
            listing.packageAddons.some(
              ({ id, unit }) => id === addonId && unit !== "guest",
            ),
        ),
      };
      break;
    }
    case "venues":
      next.selections = {
        ...next.selections,
        venueHours:
          estimate.venueMinutes === undefined
            ? undefined
            : String(estimate.venueMinutes / 60),
      };
      break;
    case "services":
      next.selections = {
        ...next.selections,
        services: next.selections.services.map((entry) =>
          entry.id === listing.id
            ? {
                ...entry,
                requestedPax: estimate.requestedPax?.toString(),
                requestedHours: estimate.requestedHours?.toString(),
                addonQuantities:
                  estimate.addonQuantities ?? entry.addonQuantities,
              }
            : entry,
        ),
      };
  }

  return next;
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
  void organizerSlug;
  void listing;

  return LOGIN_PATH;
}

export function storefrontResumeHref({
  organizerSlug,
  listing,
}: StorefrontIntent) {
  return `${storefrontHref(organizerSlug, listing)}?inquiry=resume`;
}

const pathKey = (context: StorefrontIntent) =>
  `salikha.storefront-inquiry.path:${storefrontHref(context.organizerSlug, context.listing)}`;

// Catalog pages share a working draft. A custom request must never replace it.
function storageKey({
  organizerId,
  conversationId,
  listing,
}: StorefrontInquiryContext) {
  const key = `salikha.storefront-inquiry.v4:${organizerId}`;

  if (conversationId) return `${key}:${conversationId}`;

  return listing && isInquiryCollection(listing.collection)
    ? key
    : `${key}:custom`;
}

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
  now = new Date(),
) {
  const errors: InquiryValidationErrors = {};

  if (!fields.eventType.trim()) errors.eventType = "Enter an event type.";

  if (!fields.contactName.trim()) errors.contactName = "Enter a contact name.";

  if (!isValidPhoneNumber(fields.phoneNumber))
    errors.phoneNumber = "Enter a phone number with 7 to 15 digits.";

  for (const [key, max] of Object.entries(inquiryFieldLimits)) {
    const value = fields[key as keyof typeof inquiryFieldLimits];

    if (value.length > max || value.includes("\0"))
      errors[key] = `Use ${max} characters or fewer.`;
  }

  if (!days.length || days.length > maxInquiryDates)
    errors.days = `Choose between 1 and ${maxInquiryDates} event days.`;

  const dates = days.map((day) => day.date);

  const earliest = earliestSelectableEventDate(now);
  days.forEach((day, index) => {
    const error = dateError(day.date, index, dates, earliest);

    if (error) errors[`date-${day.id}`] = error;

    const guests = Number(day.guestCount);

    if (
      !/^\d+$/.test(day.guestCount) ||
      !Number.isInteger(guests) ||
      guests < 1 ||
      guests > maxInquiryGuests
    )
      errors[`guestCount-${day.id}`] =
        `Enter a whole number from 1 to ${maxInquiryGuests}.`;

    if (
      day.notes.includes("\0") ||
      day.notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH
    )
      errors[`notes-${day.id}`] =
        `Use ${MAX_SPECIAL_REQUESTS_LENGTH} characters or fewer.`;

    for (const [key, value] of Object.entries(
      inquirySelectionErrors(day.selections),
    ))
      errors[`${key}-${day.id}`] = value;
  });

  return errors;
}

export function inquirySelectionErrors(selections: InquirySelections) {
  const { services } = selections;
  const errors: InquiryValidationErrors = {};
  const ids = new Set<string>();

  if (!selections.package && !selections.venue && !services.length)
    errors.selections = "Choose a package, venue, or service.";

  if (selections.venueKind === "customer_provided") {
    const venue = selections.customerVenue;

    if (
      !venue?.name.trim() ||
      venue.name.length > MAX_CONTACT_NAME_LENGTH ||
      venue.name.includes("\0")
    )
      errors.venueName = "Enter a valid venue name.";

    if (
      !venue?.address.trim() ||
      venue.address.length > MAX_PREFERRED_VENUE_LOCATION_LENGTH ||
      venue.address.includes("\0")
    )
      errors.venueAddress = "Enter a valid venue address.";

    if (
      venue &&
      !customerVenueSchema.safeParse(venue).success &&
      !errors.venueName &&
      !errors.venueAddress
    )
      errors.venueInstructions = "Check the venue instructions.";
  }

  if (
    selections.packageAddons &&
    !packageAddonChoicesSchema.safeParse(selections.packageAddons).success
  )
    errors.packageAddons = "Enter valid whole package add-on quantities.";

  if (selections.venue && selections.venueHours !== undefined) {
    const minutes = Math.round(Number(selections.venueHours) * 60);

    if (
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > MAX_VENUE_MINUTES
    )
      errors.venueHours = "Enter valid hours at this venue.";
  }

  if (services.length > MAX_BOOKING_ADDON_SERVICES)
    errors.services = `Choose at most ${MAX_BOOKING_ADDON_SERVICES} services.`;

  for (const {
    id,
    requestedHours,
    requestedPax,
    notes,
    addonQuantities,
  } of services) {
    if (ids.has(id.toLowerCase()))
      errors[`service-${id}`] = "Choose each service only once per day.";

    ids.add(id.toLowerCase());

    if (
      addonQuantities &&
      !packageAddonChoicesSchema.safeParse(addonQuantities).success
    )
      errors[`serviceAddons-${id}`] =
        "Enter valid whole service add-on quantities.";

    const hours = Number(requestedHours);

    if (
      requestedHours &&
      (!Number.isFinite(hours) || hours <= 0 || hours > MAX_BOOKING_ADDON_HOURS)
    )
      errors[`requestedHours-${id}`] =
        `Enter hours above 0 up to ${MAX_BOOKING_ADDON_HOURS}.`;

    const pax = Number(requestedPax);

    if (
      requestedPax &&
      (!Number.isInteger(pax) || pax < 1 || pax > maxInquiryGuests)
    )
      errors[`requestedPax-${id}`] =
        `Enter a whole number from 1 to ${maxInquiryGuests}.`;

    if (
      notes &&
      (notes.includes("\0") ||
        notes.trim().length > MAX_SPECIAL_REQUESTS_LENGTH)
    )
      errors[`serviceNotes-${id}`] = "Check the service notes.";
  }

  return errors;
}

export function inquiryPayload(
  { fields, days, dayChoiceVersion }: InquiryDraft,
  attempt: NonNullable<InquiryDraft["attempt"]>,
): OrganizerInquiryInput {
  return {
    submissionKey: attempt.submissionKey,
    expectedCustomerId: attempt.customerId,
    eventType: fields.eventType.trim(),
    contactName: fields.contactName.trim(),
    phoneNumber: fields.phoneNumber.trim(),
    timeZone: fields.timeZone,
    budget: fields.budget.trim() || undefined,
    notes: fields.details.trim() || undefined,
    // Browser keys identify unsaved rows only. The server assigns event day IDs.
    requestedDays: days.map(
      ({ date, startsAt, endsAt, guestCount, notes, selections }) => {
        const venue = (() => {
          if (
            (selections.venueKind === "customer_provided" ||
              selections.venueKind === "help_requested") &&
            selections.venue
          )
            throw new Error("Venue details do not match the selected arrangement");

          if (selections.venueKind === "customer_provided") {
            if (!selections.customerVenue)
              throw new Error("Customer venue details are required");

            return {
              venueKind: "customer_provided" as const,
              venueId: null,
              customerVenue: {
                name: selections.customerVenue.name.trim(),
                address: selections.customerVenue.address.trim(),
                instructions:
                  selections.customerVenue.instructions.trim() || null,
              },
            };
          }

          if (selections.venueKind === "help_requested")
            return { venueKind: "help_requested" as const, venueId: null };

          return {
            venueId: selections.venue?.id ?? null,
            ...(selections.venueKind
              ? { venueKind: selections.venueKind }
              : {}),
          };
        })();

        return {
          date,
          ...(startsAt ? { startsAt } : {}),
          ...(startsAt && endsAt ? { endsAt } : {}),
          guestCount: guestCount ? Number(guestCount) : null,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          packageId: selections.package?.id ?? null,
          ...venue,
          ...(selections.packageAddons
            ? { packageAddons: selections.packageAddons }
            : {}),
          ...(selections.venueHours && selections.venue
            ? { venueMinutes: Math.round(Number(selections.venueHours) * 60) }
            : {}),
          services: selections.services.map(
            ({
              id: serviceId,
              requestedHours,
              requestedPax,
              notes,
              addonQuantities,
            }) => {
              const pax =
                requestedPax || (dayChoiceVersion === 2 ? "" : guestCount);

              return {
                serviceId,
                ...(addonQuantities ? { addonQuantities } : {}),
                ...(requestedHours
                  ? { requestedHours: Number(requestedHours) }
                  : {}),
                ...(pax ? { requestedPax: Number(pax) } : {}),
                ...(notes?.trim() ? { notes: notes.trim() } : {}),
              };
            },
          ),
        };
      },
    ),
  };
}

function validStoredSelection(
  item?: InquirySelection & {
    requestedHours?: unknown;
    requestedPax?: unknown;
    notes?: unknown;
    addonQuantities?: unknown;
    custom?: unknown;
  },
) {
  return (
    typeof item?.id === "string" &&
    item.id.trim().length > 0 &&
    typeof item.name === "string" &&
    (item.listing === undefined ||
      (item.listing.id === item.id &&
        savedListingSchema.safeParse(item.listing).success)) &&
    item.custom === undefined &&
    (item.addonQuantities === undefined ||
      packageAddonChoicesSchema.safeParse(item.addonQuantities).success) &&
    [item.requestedHours, item.requestedPax, item.notes].every(
      (value) => value === undefined || typeof value === "string",
    )
  );
}

function readStoredDayChoices(value: InquirySelections) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const choices = { ...value };
  const serviceIds = new Set<string>();
  choices.services = (Array.isArray(value.services) ? value.services : [])
    .filter((item) => {
      if (!validStoredSelection(item) || serviceIds.has(item.id)) return false;

      serviceIds.add(item.id);

      return true;
    })
    .slice(0, MAX_BOOKING_ADDON_SERVICES);

  if (!validStoredSelection(choices.package)) delete choices.package;

  if (choices.venue !== undefined && !validStoredSelection(choices.venue)) {
    delete choices.venue;
    delete choices.venueHours;
    delete choices.chooseVenue;
  }

  if (typeof choices.venueHours !== "string") delete choices.venueHours;

  if (typeof choices.chooseVenue !== "boolean") delete choices.chooseVenue;

  if (typeof choices.venueDefaulted !== "boolean") delete choices.venueDefaulted;

  if (
    ![
      "included",
      "separate",
      "none",
      "customer_provided",
      "help_requested",
    ].includes(choices.venueKind ?? "")
  )
    delete choices.venueKind;

  if (choices.customerVenue) {
    const venue = choices.customerVenue;

    if (
      typeof venue !== "object" ||
      Array.isArray(venue) ||
      [venue.name, venue.address, venue.instructions].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      delete choices.customerVenue;
    } else {
      choices.customerVenue = {
        name: venue.name ?? "",
        address: venue.address ?? "",
        instructions: venue.instructions ?? "",
      };
    }
  }

  if (Array.isArray(choices.packageAddons)) {
    const addonIds = new Set<string>();
    choices.packageAddons = choices.packageAddons
      .filter((item) => {
        if (
          !packageAddonChoiceSchema.safeParse(item).success ||
          addonIds.has(item.addonId)
        )
          return false;

        addonIds.add(item.addonId);

        return true;
      })
      .slice(0, MAX_PACKAGE_ADDONS);
  } else {
    delete choices.packageAddons;
  }

  return choices;
}

export function hasStoredInquiryFields(fields?: InquiryFields) {
  return (
    fields &&
    Object.keys(inquiryFieldLimits).every(
      (field) => typeof fields[field as keyof InquiryFields] === "string",
    ) &&
    typeof fields.timeZone === "string"
  );
}

export function readStoredInquiryDay(
  day: InquiryDay,
  frozen: boolean,
): InquiryDay | null {
  if (
    !day ||
    typeof day.id !== "string" ||
    !day.id ||
    typeof day.date !== "string" ||
    typeof day.guestCount !== "string" ||
    typeof day.notes !== "string" ||
    (day.startsAt !== undefined && typeof day.startsAt !== "string") ||
    (day.endsAt !== undefined && typeof day.endsAt !== "string") ||
    (day.schedule &&
      (typeof day.schedule.startDate !== "string" ||
        typeof day.schedule.startTime !== "string"))
  )
    return null;

  const selections = readStoredDayChoices(day.selections);

  // A retried submission must keep the original payload for its submission key.
  if (
    !selections ||
    (frozen && JSON.stringify(selections) !== JSON.stringify(day.selections))
  )
    return null;

  return { ...day, selections };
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
  // Earlier tabs kept custom drafts in the organizer's catalog slot.
  const legacyCustom =
    context &&
    key === `salikha.storefront-inquiry.v4:${context.organizerId}` &&
    storageKey(context) === key + ":custom";

  if (
    !context ||
    typeof context.organizerId !== "string" ||
    typeof context.organizerName !== "string" ||
    !validSlug(context.organizerSlug) ||
    (!legacyCustom && key !== storageKey(context)) ||
    (context.estimateChoices !== undefined &&
      !validEstimateChoices(context.estimateChoices)) ||
    !hasStoredInquiryFields(draft?.fields) ||
    !Array.isArray(draft.days) ||
    !draft.days.length ||
    draft.days.length > maxInquiryDates
  )
    return null;

  const ids = new Set<string>();
  const days: InquiryDay[] = [];

  for (const rawDay of draft.days as InquiryDay[]) {
    const day = readStoredInquiryDay(rawDay, Boolean(draft.attempt));

    if (
      !day ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        day.id,
      ) ||
      ids.has(day.id)
    )
      return null;

    ids.add(day.id);
    days.push(day);
  }

  if (
    draft.attempt &&
    (typeof draft.attempt.customerId !== "string" ||
      typeof draft.attempt.submissionKey !== "string")
  )
    return null;

  if (
    legacyCustom &&
    !window.sessionStorage.getItem(storageKey(context)) &&
    saveStorefrontInquiryDraft(context, draft)
  )
    window.sessionStorage.removeItem(key);

  return { context, draft: { ...draft, days } };
}

export function readStorefrontInquiryDraft(
  intent: StorefrontIntent,
  current?: StorefrontInquiryContext,
) {
  try {
    if (current) {
      const key = storageKey(current);
      const saved =
        readStoredDraft(key) ??
        (key.endsWith(":custom")
          ? readStoredDraft(
              `salikha.storefront-inquiry.v4:${current.organizerId}`,
            )
          : null);

      return saved && storageKey(saved.context) === key ? saved : null;
    }

    const saved = readStoredDraft(
      window.sessionStorage.getItem(pathKey(intent)),
    );

    return saved &&
      !saved.context.conversationId &&
      storageKey({ ...saved.context, listing: intent.listing }) ===
        storageKey(saved.context) &&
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
