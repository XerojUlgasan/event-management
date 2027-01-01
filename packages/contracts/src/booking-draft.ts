import { z } from "zod";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PACKAGE_ADDON_QUANTITY,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_TIME_ZONE_LENGTH,
  MAX_VENUE_MINUTES,
} from "./limits/booking-requests.js";
import { MAX_PACKAGE_ADDONS } from "./limits/catalog.js";

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"), "Invalid text");

const id = z.string().uuid().toLowerCase();

const guestCount = z.number().int().positive().max(2147483647);

const timeZone = text(MAX_TIME_ZONE_LENGTH).refine((zone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });

    return true;
  } catch {
    return false;
  }
}, "Invalid event time zone");

const phoneNumberCharacters = /^\+?[\d\s().-]+$/;

/** Accept local or international formats with 7 to 15 digits. */
export function isValidPhoneNumber(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");

  return (
    phoneNumberCharacters.test(trimmed) &&
    digits.length >= 7 &&
    digits.length <= 15
  );
}

export const phoneNumberSchema = text(MAX_PHONE_NUMBER_LENGTH).refine(
  isValidPhoneNumber,
  "Enter a valid phone number.",
);

const date = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"), "Invalid date");

const timestamp = z.iso.datetime({ offset: true });

/** Hour and item add-ons. Additional guests come from the guest count. */
export const packageAddonChoiceSchema = z.strictObject({
  addonId: z.string().min(1).max(100),
  quantity: z.number().int().positive().max(MAX_PACKAGE_ADDON_QUANTITY),
});

export const packageAddonChoicesSchema = z
  .array(packageAddonChoiceSchema)
  .max(MAX_PACKAGE_ADDONS)
  .refine(
    (items) =>
      new Set(items.map(({ addonId }) => addonId)).size === items.length,
    "Choose each package add-on only once",
  );

export const requestedDayServiceSchema = z.strictObject({
  serviceId: id,
  addonQuantities: packageAddonChoicesSchema.optional(),
  requestedHours: z.number().positive().max(MAX_BOOKING_ADDON_HOURS).optional(),
  requestedPax: guestCount.optional(),
  notes: text(MAX_SPECIAL_REQUESTS_LENGTH).optional(),
});

const dayServices = z
  .array(requestedDayServiceSchema)
  .max(MAX_BOOKING_ADDON_SERVICES)
  .refine(
    (items) =>
      new Set(items.map((item) => item.serviceId)).size === items.length,
    "Choose each service only once per day",
  );

export const requestedDaySchema = z.strictObject({
  eventDayId: id.optional(),
  date,
  startsAt: timestamp.nullable().optional(),
  endsAt: timestamp.nullable().optional(),
  guestCount: guestCount.nullable().optional(),
  setup: text(300).nullable().optional(),
  notes: text(MAX_SPECIAL_REQUESTS_LENGTH).nullable().optional(),
  venueId: id.nullable().optional(),
  venueKind: z.enum(["included", "separate", "none"]).optional(),
  /** Total time at a separately chosen venue, not only the overtime. */
  venueMinutes: z
    .number()
    .int()
    .positive()
    .max(MAX_VENUE_MINUTES)
    .nullable()
    .optional(),
  packageId: id.nullable().optional(),
  packageAddons: packageAddonChoicesSchema.optional(),
  services: dayServices.optional(),
});

export function uniqueDays(days: { date: string; eventDayId?: string }[]) {
  const ids = days.flatMap((day) => (day.eventDayId ? [day.eventDayId] : []));

  return (
    new Set(days.map((day) => day.date)).size === days.length &&
    new Set(ids).size === ids.length
  );
}

export function hasAtLeastOneSelection(day: {
  packageId?: string | null;
  venueId?: string | null;
  services?: readonly unknown[];
}): boolean {
  return (
    Boolean(day.packageId) ||
    Boolean(day.venueId) ||
    Boolean(day.services?.length)
  );
}

const venueText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"), "Invalid text");

export const customerVenueSchema = z.strictObject({
  name: venueText(200),
  address: venueText(MAX_PREFERRED_VENUE_LOCATION_LENGTH),
  instructions: z
    .string()
    .trim()
    .max(MAX_SPECIAL_REQUESTS_LENGTH)
    .refine((value) => !value.includes("\0"), "Invalid text")
    .nullish()
    .transform((value) => value || null),
});

export const venueChoiceSchema = z.discriminatedUnion("venueKind", [
  z.strictObject({ venueKind: z.literal("included"), venueId: id }),
  z.strictObject({ venueKind: z.literal("separate"), venueId: id }),
  z.strictObject({
    venueKind: z.literal("customer_provided"),
    venueId: z.null(),
    customerVenue: customerVenueSchema,
  }),
  z.strictObject({ venueKind: z.literal("help_requested"), venueId: z.null() }),
]);

const committedDayFields = requestedDaySchema.omit({
  venueKind: true,
  venueId: true,
});

export const committedVenueDaySchema = z
  .discriminatedUnion("venueKind", [
    committedDayFields.extend(venueChoiceSchema.options[0].shape),
    committedDayFields.extend(venueChoiceSchema.options[1].shape),
    committedDayFields.extend(venueChoiceSchema.options[2].shape),
    committedDayFields.extend(venueChoiceSchema.options[3].shape),
  ])
  .refine(
    (day) =>
      (day.venueKind !== "customer_provided" &&
        day.venueKind !== "help_requested") ||
      day.venueMinutes == null,
    { message: "Venue time requires a catalog venue", path: ["venueMinutes"] },
  )
  .refine(hasAtLeastOneSelection, "Choose a package, catalog venue or service");

export const requestedDaysSchema = z
  .array(z.union([committedVenueDaySchema, requestedDaySchema]))
  .min(1)
  .max(366)
  .refine(uniqueDays, "Choose distinct dates and day IDs");

export const draftCustomerVenueSchema = z.strictObject({
  name: z.string().max(MAX_CONTACT_NAME_LENGTH).optional(),
  address: z.string().max(MAX_PREFERRED_VENUE_LOCATION_LENGTH).optional(),
  instructions: z
    .string()
    .max(MAX_SPECIAL_REQUESTS_LENGTH)
    .nullable()
    .optional(),
});

export const draftVenueChoiceSchema = z.strictObject({
  venueKind: z
    .enum(["included", "separate", "customer_provided", "help_requested"])
    .optional(),
  venueId: id.nullable().optional(),
  customerVenue: draftCustomerVenueSchema.optional(),
});

export const bookingDraftDaySchema = requestedDaySchema.extend({
  eventDayId: id,
  venueKind: z
    .enum([
      "included",
      "separate",
      "none",
      "customer_provided",
      "help_requested",
    ])
    .optional(),
  customerVenue: draftCustomerVenueSchema.optional(),
});

function hasCompatibleDraftVenue(day: z.infer<typeof bookingDraftDaySchema>) {
  if (day.venueKind === "help_requested")
    return !day.venueId && !day.customerVenue && day.venueMinutes == null;

  if (day.venueKind === "customer_provided")
    return !day.venueId && day.venueMinutes == null;

  if (
    day.venueKind === "included" ||
    day.venueKind === "separate" ||
    day.venueKind === "none"
  )
    return !day.customerVenue;

  return true;
}

const draftDays = z
  .array(bookingDraftDaySchema)
  .max(366)
  .refine(
    (days) => days.every(hasCompatibleDraftVenue),
    "Venue details do not match the selected arrangement",
  )
  .refine(uniqueDays, "Choose distinct dates and day IDs");

const scalarFields = {
  eventType: text(MAX_EVENT_TYPE_LENGTH),
  timeZone,
  contactName: text(MAX_CONTACT_NAME_LENGTH),
  phoneNumber: text(MAX_PHONE_NUMBER_LENGTH),
  specialRequests: text(MAX_SPECIAL_REQUESTS_LENGTH),
  budget: text(MAX_EVENT_TYPE_LENGTH),
};

export const bookingDraftFieldsSchema = z
  .strictObject({
    ...scalarFields,
    requestedDays: draftDays,
  })
  .partial();

export type BookingDraftFields = z.infer<typeof bookingDraftFieldsSchema>;

const dayPatchSchema = bookingDraftDaySchema
  .partial()
  .refine(({ eventDayId, date }) => Boolean(eventDayId || date), {
    message: "A new day needs a specific date",
    path: ["date"],
  })
  .refine(({ venueKind, venueId, customerVenue }) => {
    if (venueKind === "help_requested") return !venueId && !customerVenue;

    if (venueKind === "customer_provided") return !venueId;

    if (
      venueKind === "included" ||
      venueKind === "separate" ||
      venueKind === "none"
    )
      return !customerVenue;

    return true;
  }, "Venue details do not match the selected arrangement");

export const bookingDraftPatchSchema = z
  .strictObject({
    eventType: scalarFields.eventType.nullable(),
    timeZone: timeZone.nullable(),
    contactName: scalarFields.contactName.nullable(),
    phoneNumber: phoneNumberSchema.nullable(),
    specialRequests: scalarFields.specialRequests.nullable(),
    budget: scalarFields.budget.nullable(),
    upsertDays: z
      .array(dayPatchSchema)
      .max(366)
      .refine((days) => {
        const ids = days.flatMap(({ eventDayId }) =>
          eventDayId ? [eventDayId] : [],
        );

        return new Set(ids).size === ids.length;
      }, "Choose each day only once"),
    removeDayIds: z
      .array(id)
      .max(366)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Choose each day only once",
      ),
  })
  .partial()
  .refine(
    ({ upsertDays, removeDayIds }) => {
      const removed = new Set(removeDayIds);

      return !upsertDays?.some(
        ({ eventDayId }) => eventDayId && removed.has(eventDayId),
      );
    },
    {
      message: "A day cannot be updated and removed together",
      path: ["upsertDays"],
    },
  );

export type BookingDraftPatch = z.infer<typeof bookingDraftPatchSchema>;

export function applyBookingDraftPatch(
  fields: BookingDraftFields,
  patch: BookingDraftPatch,
): BookingDraftFields {
  const current = bookingDraftFieldsSchema.parse(fields);
  const {
    upsertDays = [],
    removeDayIds = [],
    ...changes
  } = bookingDraftPatchSchema.parse(patch);

  const next = bookingDraftFieldsSchema.parse(
    Object.fromEntries(
      Object.entries({ ...current, ...changes }).filter(
        ([, value]) => value != null,
      ),
    ),
  );

  const days = new Map(
    (current.requestedDays ?? []).map((day) => [day.eventDayId, day]),
  );

  for (const dayId of removeDayIds) days.delete(dayId);

  for (const change of upsertDays) {
    const eventDayId = change.eventDayId ?? crypto.randomUUID();
    const previous = days.get(eventDayId);

    if (change.eventDayId && !previous)
      throw new Error("Choose a day on the current draft");

    const mergedDay = bookingDraftDaySchema.parse({
      ...previous,
      // Add-ons and venue time belong to the listing they were chosen for.
      ...(change.packageId !== undefined &&
        change.packageId !== previous?.packageId && {
          packageAddons: undefined,
        }),
      ...(change.venueId !== undefined &&
        change.venueId !== previous?.venueId && { venueMinutes: undefined }),
      ...change,
      ...(change.venueKind !== undefined &&
        change.venueKind !== previous?.venueKind && {
          ...(change.venueKind === "customer_provided" ||
          change.venueKind === "help_requested"
            ? { venueId: null, venueMinutes: undefined }
            : { customerVenue: undefined }),
          ...(change.venueKind === "help_requested" && {
            customerVenue: undefined,
          }),
        }),
      ...(change.customerVenue !== undefined &&
        change.venueKind !== "help_requested" && {
          customerVenue: {
            ...previous?.customerVenue,
            ...change.customerVenue,
          },
        }),
      eventDayId,
    });

    if (!hasCompatibleDraftVenue(mergedDay))
      throw new Error("Venue details do not match the selected arrangement");

    days.set(eventDayId, mergedDay);
  }

  if (current.requestedDays || upsertDays.length || removeDayIds.length)
    next.requestedDays = draftDays.parse([...days.values()]);

  return next;
}
