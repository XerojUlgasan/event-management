import { z } from "zod";
import {
  bookingDraftFieldsSchema,
  bookingVenueModeSchema,
  phoneNumberSchema,
} from "./booking-draft.js";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
} from "./limits/booking-requests.js";

const fields = bookingDraftFieldsSchema.shape;

const id = z.string().uuid().toLowerCase();

const date = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"), "Invalid date");

const serviceRequest = z
  .strictObject({
    serviceId: id.optional(),
    customName: fields.eventType,
    requestedHours: z
      .number()
      .positive()
      .max(MAX_BOOKING_ADDON_HOURS)
      .optional(),
    notes: fields.specialRequests,
  })
  .refine(
    (service) => Boolean(service.serviceId) !== Boolean(service.customName),
    "Supply a catalog service ID or a custom service name",
  )
  .refine(
    (service) =>
      !service.serviceId ||
      service.requestedHours === undefined ||
      Number.isInteger(service.requestedHours),
    "Catalog service hours must be whole numbers",
  );

export const organizerInquirySchema = z
  .strictObject({
    submissionKey: id,
    conversationId: id.optional(),
    expectedCustomerId: id.optional(),
    eventType: fields.eventType.unwrap(),
    contactName: fields.contactName.unwrap(),
    phoneNumber: phoneNumberSchema,
    timeZone: fields.timeZone.unwrap(),
    requestedDays: z.array(z.strictObject({ date })).max(366).optional(),
    dateFlexible: z.boolean().optional(),
    datePreference: fields.preferredVenueLocation,
    guestCount: fields.guestCount,
    packageId: id.optional(),
    venueId: id.optional(),
    services: z
      .array(serviceRequest)
      .max(MAX_BOOKING_ADDON_SERVICES)
      .optional(),
    venueMode: bookingVenueModeSchema.optional(),
    venueDetails: fields.preferredVenueLocation,
    notes: fields.specialRequests,
    budget: fields.budget,
  })
  .superRefine((input, ctx) => {
    const days = input.requestedDays ?? [];

    if (input.dateFlexible && days.length)
      ctx.addIssue({
        code: "custom",
        message: "Choose specific dates or a flexible date",
        path: ["requestedDays"],
      });

    if (new Set(days.map(({ date }) => date)).size !== days.length)
      ctx.addIssue({
        code: "custom",
        message: "Choose distinct dates",
        path: ["requestedDays"],
      });

    const ids =
      input.services?.map(
        ({ serviceId, customName }) =>
          serviceId ?? `custom:${customName?.toLowerCase()}`,
      ) ?? [];

    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: "custom",
        message: "Choose each service only once",
        path: ["services"],
      });

    if ((input.venueMode === "catalog") !== Boolean(input.venueId))
      ctx.addIssue({
        code: "custom",
        message: "Choose a catalog venue when using catalog mode",
        path: ["venueId"],
      });
  });

const listing = z.strictObject({ id, name: z.string().min(1) });

export const inquiryDetailsSchema = z.strictObject({
  contact: z.strictObject({
    name: fields.contactName.unwrap(),
    phoneNumber: phoneNumberSchema,
  }),
  guestCount: fields.guestCount.unwrap().nullable(),
  dateFlexible: z.boolean(),
  datePreference: fields.datePreference.unwrap().nullable(),
  package: listing.nullable(),
  venue: listing.nullable(),
  venueMode: bookingVenueModeSchema.nullable(),
  venuePreference: fields.preferredVenueLocation.unwrap().nullable(),
  notes: fields.specialRequests.unwrap().nullable(),
  budget: fields.budget.unwrap().nullable(),
});

export type OrganizerInquiryInput = z.infer<typeof organizerInquirySchema>;

export type InquiryDetails = z.infer<typeof inquiryDetailsSchema>;

export function hasRequestedInquiryVenue(
  details: Pick<InquiryDetails, "venue" | "venueMode" | "venuePreference">,
) {
  return Boolean(
    details.venue ||
    (details.venueMode !== "need_venue" && details.venuePreference?.trim()),
  );
}
