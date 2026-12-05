import { z } from "zod";
import {
  bookingDraftFieldsSchema,
  phoneNumberSchema,
} from "./booking-draft.js";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
} from "./limits/booking-requests.js";

const id = z.string().uuid().toLowerCase();

const date = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"), "Invalid date");

const venueMode = z.enum(["catalog", "outside", "need_venue"]);

export const organizerInquirySchema = z
  .strictObject({
    submissionKey: id,
    expectedCustomerId: id.optional(),
    eventType: bookingDraftFieldsSchema.shape.eventType.unwrap(),
    contactName: bookingDraftFieldsSchema.shape.contactName.unwrap(),
    phoneNumber: phoneNumberSchema,
    timeZone: bookingDraftFieldsSchema.shape.timeZone.unwrap(),
    requestedDays: z.array(z.strictObject({ date })).max(366).optional(),
    dateFlexible: z.boolean().optional(),
    datePreference: bookingDraftFieldsSchema.shape.preferredVenueLocation,
    guestCount: bookingDraftFieldsSchema.shape.guestCount,
    packageId: id.optional(),
    venueId: id.optional(),
    services: z
      .array(
        z.strictObject({
          serviceId: id,
          requestedHours: z
            .number()
            .int()
            .positive()
            .max(MAX_BOOKING_ADDON_HOURS)
            .optional(),
        }),
      )
      .max(MAX_BOOKING_ADDON_SERVICES)
      .optional(),
    venueMode: venueMode.optional(),
    venueDetails: bookingDraftFieldsSchema.shape.preferredVenueLocation,
    notes: bookingDraftFieldsSchema.shape.specialRequests,
    budget: bookingDraftFieldsSchema.shape.budget,
  })
  .superRefine((input, ctx) => {
    const days = input.requestedDays ?? [];

    if (!days.length && input.dateFlexible !== true)
      ctx.addIssue({
        code: "custom",
        message: "Choose dates or mark them flexible",
        path: ["requestedDays"],
      });

    if (new Set(days.map(({ date }) => date)).size !== days.length)
      ctx.addIssue({
        code: "custom",
        message: "Choose distinct dates",
        path: ["requestedDays"],
      });

    const ids = input.services?.map(({ serviceId }) => serviceId) ?? [];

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

export const inquiryDetailsSchema = z.object({
  contact: z.object({ name: z.string(), phoneNumber: z.string() }).optional(),
  dateFlexible: z.boolean(),
  datePreference: z.string().nullable(),
  package: z.object({ id, name: z.string() }).nullable(),
  venue: z.object({ id, name: z.string() }).nullable(),
  services: z.array(
    z.object({
      serviceId: id,
      name: z.string(),
      requestedHours: z.number().nullable(),
    }),
  ),
  venueMode: venueMode.nullable(),
  venueDetails: z.string().nullable(),
  notes: z.string().nullable(),
  budget: z.string().nullable(),
});

export type OrganizerInquiryInput = z.infer<typeof organizerInquirySchema>;

export type InquiryDetails = z.infer<typeof inquiryDetailsSchema>;
