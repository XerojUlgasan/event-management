import { z } from "zod";
import { servicePricingSchema } from "./catalog-service-terms.js";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_TIME_ZONE_LENGTH,
} from "./limits/booking-requests.js";

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"), "Invalid text");

const id = z.string().uuid().toLowerCase();

const guestCount = z.number().int().positive().max(2147483647);

const requestedDates = z
  .array(z.iso.date().refine((date) => !date.startsWith("0000-")))
  .max(366)
  .refine(
    (dates) => new Set(dates).size === dates.length,
    "Choose distinct requested dates",
  );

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

const serviceFields = {
  serviceId: id.optional(),
  customName: text(MAX_EVENT_TYPE_LENGTH).optional(),
  hours: z.number().positive().max(2147483647).optional(),
  notes: text(MAX_SPECIAL_REQUESTS_LENGTH).optional(),
};

const hasServiceIdentity = (item: {
  serviceId?: string;
  customName?: string;
}) => Boolean(item.serviceId) !== Boolean(item.customName);

const serviceIdentityError =
  "Supply a catalog service ID or a custom service name";

const serviceSchema = z
  .strictObject(serviceFields)
  .refine(hasServiceIdentity, serviceIdentityError);

const servicePatchSchema = z
  .strictObject({
    ...serviceFields,
    hours: serviceFields.hours.nullable(),
    notes: serviceFields.notes.nullable(),
  })
  .refine(hasServiceIdentity, serviceIdentityError);

function uniqueServices(items: { serviceId?: string; customName?: string }[]) {
  return (
    new Set(
      items.map(
        (item) => item.serviceId ?? `custom:${item.customName?.toLowerCase()}`,
      ),
    ).size === items.length
  );
}

const serviceList = z
  .array(serviceSchema)
  .max(MAX_BOOKING_ADDON_SERVICES)
  .refine(uniqueServices, "Choose each service only once");

export const bookingVenueModeSchema = z.enum([
  "catalog",
  "outside",
  "need_venue",
]);

const preferenceFields = {
  dateIntent: z.enum(["one_day", "multi_day"]),
  dateFlexible: z.boolean(),
  datePreference: text(MAX_PREFERRED_VENUE_LOCATION_LENGTH),
  venueMode: bookingVenueModeSchema,
};

const scalarFields = {
  ...preferenceFields,
  venueId: id,
  eventType: text(MAX_EVENT_TYPE_LENGTH),
  requestedDates,
  timeZone,
  guestCount,
  contactName: text(MAX_CONTACT_NAME_LENGTH),
  phoneNumber: text(MAX_PHONE_NUMBER_LENGTH),
  preferredVenueLocation: text(MAX_PREFERRED_VENUE_LOCATION_LENGTH),
  specialRequests: text(MAX_SPECIAL_REQUESTS_LENGTH),
  packageId: id,
  budget: text(MAX_EVENT_TYPE_LENGTH),
};

export const assistantDraftDetailsSchema = z
  .strictObject({
    ...preferenceFields,
    contact: z
      .strictObject({
        name: scalarFields.contactName,
        phoneNumber: phoneNumberSchema,
      })
      .partial(),
    guestCount,
    venuePreference: scalarFields.preferredVenueLocation,
    notes: scalarFields.specialRequests,
    budget: scalarFields.budget,
  })
  .partial();

export const bookingDraftFieldsSchema = z
  .strictObject({ ...scalarFields, requestedServices: serviceList })
  .partial();

export type BookingDraftFields = z.infer<typeof bookingDraftFieldsSchema>;

export const bookingDraftPatchSchema = z
  .strictObject({
    eventType: scalarFields.eventType.nullable(),
    dateIntent: scalarFields.dateIntent.nullable(),
    dateFlexible: scalarFields.dateFlexible.nullable(),
    datePreference: scalarFields.datePreference.nullable(),
    venueMode: scalarFields.venueMode.nullable(),
    venueId: scalarFields.venueId.nullable(),
    requestedDates: requestedDates.nullable(),
    timeZone: timeZone.nullable(),
    guestCount: guestCount.nullable(),
    contactName: scalarFields.contactName.nullable(),
    phoneNumber: phoneNumberSchema.nullable(),
    preferredVenueLocation: scalarFields.preferredVenueLocation.nullable(),
    specialRequests: scalarFields.specialRequests.nullable(),
    packageId: id.nullable(),
    budget: scalarFields.budget.nullable(),
    upsertServices: z
      .array(servicePatchSchema)
      .max(MAX_BOOKING_ADDON_SERVICES)
      .refine(uniqueServices, "Choose each service only once"),
    removeServices: z
      .array(text(MAX_EVENT_TYPE_LENGTH))
      .max(MAX_BOOKING_ADDON_SERVICES),
  })
  .partial();

export type BookingDraftPatch = z.infer<typeof bookingDraftPatchSchema>;

export function applyBookingDraftPatch(
  fields: BookingDraftFields,
  patch: BookingDraftPatch,
): BookingDraftFields {
  const {
    upsertServices = [],
    removeServices = [],
    ...changes
  } = bookingDraftPatchSchema.parse(patch);

  const next = bookingDraftFieldsSchema.parse(
    Object.fromEntries(
      Object.entries({ ...fields, ...changes }).filter(
        ([, value]) => value != null,
      ),
    ),
  );

  if (patch.dateFlexible === true) delete next.requestedDates;
  else if (patch.requestedDates?.length && fields.dateFlexible) {
    next.dateFlexible = false;

    if (patch.datePreference === undefined) delete next.datePreference;
  }

  if (next.requestedDates) next.requestedDates.sort();

  // Only an unfinished date selection needs an intent. The dates themselves
  // determine the length of a completed request.
  if (
    patch.dateFlexible === true ||
    (next.dateIntent === "one_day" && next.requestedDates?.length === 1) ||
    (next.dateIntent === "multi_day" && (next.requestedDates?.length ?? 0) >= 2)
  )
    delete next.dateIntent;

  const key = (
    service: Pick<z.infer<typeof serviceSchema>, "serviceId" | "customName">,
  ) => service.serviceId ?? `custom:${service.customName?.toLowerCase()}`;

  const services = new Map(
    (fields.requestedServices ?? []).map((item) => [key(item), item]),
  );

  for (const name of removeServices) {
    const normalized = name.toLowerCase();

    if (!services.delete(normalized)) services.delete(`custom:${normalized}`);
  }

  for (const change of upsertServices) {
    const itemKey = key(change);
    const merged = { ...services.get(itemKey), ...change };
    services.set(
      itemKey,
      serviceSchema.parse({
        ...merged,
        hours: merged.hours ?? undefined,
        notes: merged.notes ?? undefined,
      }),
    );
  }

  if (services.size || fields.requestedServices || upsertServices.length)
    next.requestedServices = serviceList.parse([...services.values()]);

  return next;
}

export const bookingAddonHoursSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_BOOKING_ADDON_HOURS)
  .nullable();

export const bookingAddonOfferSchema = servicePricingSchema.safeExtend({
  totalHours: bookingAddonHoursSchema,
});

export const reviewedServiceSchema = z
  .strictObject({
    id: id.optional(),
    serviceId: id.nullable(),
    name: z.string(),
    hours: z.number().nullable(),
    notes: z.string().nullable(),
    included: z.boolean(),
    updatedAt: z.string().nullable(),
    catalogPricing: servicePricingSchema.optional(),
    origin: z.literal("admin").optional(),
    offer: bookingAddonOfferSchema.optional(),
  })
  .refine((row) => !row.offer || (!!row.id && !!row.serviceId), {
    message: "A booking add-on requires a stable ID and a catalog service",
  });

export type ReviewedBookingService = z.infer<typeof reviewedServiceSchema>;
