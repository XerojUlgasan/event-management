import { z } from "zod";
import { venueLocationSchema } from "./organizer-catalog.js";
import { packageAddonSchema } from "./catalog-service-terms.js";
import {
  inquiryDetailsSchema,
  organizerInquirySchema,
} from "./organizer-inquiry.js";

export const bookingStatusSchema = z.enum([
  "under_review",
  "needs_details",
  "accepted",
  "declined",
  "cancelled",
]);

export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const eventDayStatusSchema = z.enum([
  "requested",
  "scheduled",
  "postponed",
  "moved",
  "cancelled",
  // The organizer turned down a requested day. It stays visible with a reason.
  "declined",
]);

export type EventDayStatus = z.infer<typeof eventDayStatusSchema>;

const id = z.uuid();

const date = z.iso.date();

const instant = z.iso.datetime({ offset: true });

export const selectionAddedBySchema = z.enum(["customer", "organizer"]);

const count = z.int().positive();

export const bookingDayServiceSchema = z.object({
  serviceId: id,
  serviceVersionId: id,
  latestServiceVersionId: id,
  name: z.string(),
  requestedHours: z.number().positive().nullable(),
  addons: z.array(packageAddonSchema).optional(),
  addonQuantities: z
    .array(z.object({ addonId: z.string(), quantity: count }))
    .optional(),
  requestedPax: z.int().positive().nullish(),
  notes: z.string().nullable(),
  included: z.boolean(),
  addPriceMinor: z.number().int().nonnegative().optional(),
  // The service's own base, from its service page.
  includedPax: count.nullable(),
  includedMinutes: count.nullable(),
  allowExtraGuests: z.boolean(),
  allowExtraHours: z.boolean(),
  extraPaxRateMinor: z.number().int().nonnegative().nullable(),
  extraHourRateMinor: z.number().int().nonnegative().nullable(),
});

/** One hour or item add-on chosen for a day's package. */
export const bookingDayPackageAddonSchema = packageAddonSchema.extend({
  quantity: count,
});

export const bookingEventDaySchema = z.object({
  id,
  date,
  startsAt: instant.nullable(),
  endsAt: instant.nullable(),
  endDate: date.nullable(),
  guestCount: z.int().positive().nullable(),
  venueId: id.nullable(),
  venueKind: z.enum(["included", "separate", "none"]).nullable().optional(),
  packageVenueIds: z.array(id).optional(),
  venueVersionId: id.nullable(),
  latestVenueVersionId: id.nullable(),
  venueName: z.string().nullable(),
  /** Current published directions for the effective venue, including a package venue. */
  venueLocation: venueLocationSchema.nullable().optional(),
  // True when the venue is charged apart from the package.
  venueIsSeparate: z.boolean(),
  venueMaxGuests: count.nullable(),
  venueIncludedMinutes: count.nullable(),
  venueExcessMinutes: z.int().nonnegative(),
  venueOvertimeRateMinor: z.int().nonnegative().nullable(),
  packageId: id.nullable(),
  packageVersionId: id.nullable(),
  latestPackageVersionId: id.nullable(),
  packageName: z.string().nullable(),
  // Guests covered by the package price.
  packageMaxGuests: z.int().positive().nullable(),
  packageIncludedMinutes: count.nullable(),
  packageAddons: z.array(bookingDayPackageAddonSchema),
  unavailablePackageAddonCount: z.int().nonnegative().optional(),
  packageVenueId: id.nullable(),
  packageVenueName: z.string().nullable(),
  packageVenueMaxGuests: count.nullable(),
  setup: z.string().nullable(),
  notes: z.string().nullable(),
  services: z.array(bookingDayServiceSchema),
  status: eventDayStatusSchema,
  replacementEventDayId: id.nullable(),
  // Shown to the customer. Set only when the status is "declined".
  declineReason: z.string().nullable(),
  updatedAt: instant,
});

export type BookingEventDay = z.infer<typeof bookingEventDaySchema>;

export const dayChangeDeclineReasonMaxLength = 500;

export const dayChangeDeclineReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(dayChangeDeclineReasonMaxLength);

export type DayChangeRequest = {
  id: string;
  bookingId: string;
  eventDayId: string;
  customerName: string;
  eventType: string | null;
  date: string;
  startsAt: string | null;
  endsAt: string | null;
  timeZone: string;
  kind: "cancel" | "reschedule";
  proposedDate: string | null;
  status: "pending" | "approved" | "declined" | "closed";
  declineReason: string | null;
  replacementDayId: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export const salesMilestoneSchema = z.enum([
  "booking_confirmed",
  "inquiry_closed",
  "quote_sent",
]);

export type SalesMilestone = z.infer<typeof salesMilestoneSchema>;

export const inquiryTerminalStateSchema = z.enum([
  "confirmed",
  "declined",
  "cancelled",
  "closed",
]);

export function inquiryTerminalState(booking: {
  status: string;
  salesMilestone?: SalesMilestone | null;
  eventDays?: readonly { status: EventDayStatus }[];
}) {
  if (booking.status === "declined" || booking.status === "cancelled")
    return booking.status;

  if (booking.salesMilestone === "inquiry_closed") return "closed";

  if (
    booking.eventDays?.some(({ status }) => status === "scheduled") &&
    booking.eventDays.every(
      ({ status }) => status !== "requested" && status !== "postponed",
    )
  )
    return "confirmed";

  return null;
}

export const bookingRequestSchema = z.object({
  id,
  organizerId: id,
  organizerName: z.string().nullable(),
  customerId: id.nullable(),
  eventType: z.string(),
  timeZone: z.string(),
  inquiryDetails: inquiryDetailsSchema,
  eventDays: z.array(bookingEventDaySchema),
  salesMilestone: salesMilestoneSchema.nullable(),
  status: bookingStatusSchema,
  submittedAt: instant,
  createdAt: instant,
  updatedAt: instant,
});

export type BookingRequest = z.infer<typeof bookingRequestSchema>;

export const createBookingRequestSchema = organizerInquirySchema
  .omit({ expectedCustomerId: true, notes: true })
  .extend({
    specialRequests: organizerInquirySchema.shape.notes,
  });

export type CreateBookingRequestInput = z.infer<
  typeof createBookingRequestSchema
>;

export const saveRequestedDayTimesSchema = z
  .strictObject({
    startsAt: instant,
    endsAt: instant,
    expectedUpdatedAt: instant,
  })
  .refine(({ startsAt, endsAt }) => Date.parse(endsAt) > Date.parse(startsAt), {
    message: "End must be after start",
    path: ["endsAt"],
  });

const filterId = z.uuid().toLowerCase().optional();

export const customerBookingFiltersSchema = z.object({
  organizerId: filterId,
  packageId: filterId,
  serviceId: filterId,
  venueId: filterId,
});

const organizerOption = z.object({ id: z.uuid(), name: z.string() });

const catalogOption = organizerOption.extend({ organizerId: z.uuid() });

export const customerBookingOptionsSchema = z.object({
  organizers: z.array(organizerOption),
  packages: z.array(catalogOption),
  services: z.array(catalogOption),
  venues: z.array(catalogOption),
});

export const bookingRequestsPageSchema = z.object({
  bookingRequests: z.array(bookingRequestSchema),
  nextCursor: z.string().nullable(),
  filterOptions: customerBookingOptionsSchema.optional(),
});

export type CustomerBookingFilters = z.infer<
  typeof customerBookingFiltersSchema
>;

export type CustomerBookingOptions = z.infer<
  typeof customerBookingOptionsSchema
>;
