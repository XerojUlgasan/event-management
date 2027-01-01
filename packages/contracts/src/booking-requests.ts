import { z } from "zod";
import { venueLocationSchema } from "./organizer-catalog.js";
import { packageAddonSchema } from "./catalog-service-terms.js";
import {
  hasAtLeastOneSelection,
  packageAddonChoicesSchema,
  requestedDaySchema,
  uniqueDays,
} from "./booking-draft.js";

export { draftVenueChoiceSchema } from "./booking-draft.js";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "./limits/booking-requests.js";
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

const customerVenueReadSchema = z.strictObject({
  name: z.string(),
  address: z.string(),
  instructions: z.string().nullable(),
});

export const bookingDayServiceSchema = z.object({
  // Supplied by the day reader once the Wave 2 producer is integrated.
  serviceLineId: id.optional(),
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
  venueKind: z
    .enum([
      "included",
      "separate",
      "none",
      "customer_provided",
      "help_requested",
    ])
    .nullable()
    .optional(),
  customerVenue: customerVenueReadSchema.nullable().optional(),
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

// Staged read shape: the day reader must supply these fields before consumers use it.
export const authorizedBookingEventDaySchema = bookingEventDaySchema.extend({
  venueKind: z
    .enum([
      "included",
      "separate",
      "none",
      "customer_provided",
      "help_requested",
    ])
    .nullable(),
  customerVenue: customerVenueReadSchema.nullable(),
  services: z.array(bookingDayServiceSchema.extend({ serviceLineId: id })),
});

export type AuthorizedBookingEventDay = z.infer<
  typeof authorizedBookingEventDaySchema
>;

export const dayChangeDeclineReasonMaxLength = 500;

export const dayChangeDeclineReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(dayChangeDeclineReasonMaxLength);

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

export const proposedVenueSchema = z.discriminatedUnion("venueKind", [
  z.strictObject({ venueKind: z.literal("catalog"), venueId: id }),
  z.strictObject({
    venueKind: z.literal("customer_provided"),
    customerVenue: customerVenueSchema,
  }),
]);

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
    committedDayFields.extend({
      venueKind: z.literal("included"),
      venueId: id,
    }),
    committedDayFields.extend({
      venueKind: z.literal("separate"),
      venueId: id,
    }),
    committedDayFields.extend({
      venueKind: z.literal("customer_provided"),
      venueId: z.null(),
      customerVenue: customerVenueSchema,
    }),
    committedDayFields.extend({
      venueKind: z.literal("help_requested"),
      venueId: z.null(),
    }),
  ])
  .refine(
    (day) =>
      (day.venueKind !== "customer_provided" &&
        day.venueKind !== "help_requested") ||
      day.venueMinutes == null,
    { message: "Venue time requires a catalog venue", path: ["venueMinutes"] },
  )
  .refine(hasAtLeastOneSelection, "Choose a package, catalog venue or service");

export const requestedVenueChangeSchema = z.strictObject({
  kind: z.literal("venue_change"),
  expectedUpdatedAt: instant,
  payload: z.union([
    proposedVenueSchema,
    z.strictObject({ venueKind: z.literal("help_requested") }),
  ]),
});

const serviceValuesSchema = z.strictObject({
  requestedPax: z.int().positive().max(2147483647).optional(),
  requestedHours: z.number().positive().max(MAX_BOOKING_ADDON_HOURS).optional(),
  addonQuantities: packageAddonChoicesSchema.optional(),
});

export const serviceOperationSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add"),
    catalogServiceId: id,
    values: serviceValuesSchema,
  }),
  z.strictObject({
    op: z.literal("update"),
    serviceLineId: id,
    values: serviceValuesSchema.refine(
      (values) => Object.values(values).some((value) => value !== undefined),
      "Supply a value to update",
    ),
  }),
  z.strictObject({ op: z.literal("remove"), serviceLineId: id }),
]);

export const serviceChangesSchema = z
  .array(serviceOperationSchema)
  .min(1)
  .max(MAX_BOOKING_ADDON_SERVICES)
  .refine((changes) => {
    const targets = changes.map((change) =>
      change.op === "add"
        ? `catalog:${change.catalogServiceId.toLowerCase()}`
        : `line:${change.serviceLineId.toLowerCase()}`,
    );

    return new Set(targets).size === targets.length;
  }, "Choose each service target only once");

export const dayChangeProposalSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cancel"), payload: z.strictObject({}) }),
  z.strictObject({
    kind: z.literal("reschedule"),
    payload: z.strictObject({
      proposedDate: z.iso.date().refine((value) => !value.startsWith("0000-")),
    }),
  }),
  z.strictObject({
    kind: z.literal("venue_change"),
    payload: proposedVenueSchema,
  }),
  z.strictObject({
    kind: z.literal("service_change"),
    payload: z.strictObject({ changes: serviceChangesSchema }),
  }),
]);

export const dayChangeDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("approve"),
    availabilityConfirmed: z.boolean().optional(),
  }),
  z.strictObject({
    decision: z.literal("decline"),
    declineReason: dayChangeDeclineReasonSchema,
  }),
]);

export const existingDayChangeInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cancel"), proposedDate: z.null() }),
  z.strictObject({
    kind: z.literal("reschedule"),
    proposedDate: z.iso.date().refine((value) => !value.startsWith("0000-")),
  }),
]);

export type VenueChoice = z.infer<typeof venueChoiceSchema>;

export type VenueChoiceInput = z.input<typeof venueChoiceSchema>;

export type DayChangeProposal = z.infer<typeof dayChangeProposalSchema>;

export type DayChangeDecision = z.infer<typeof dayChangeDecisionSchema>;

export type RequestedVenueChange = z.input<typeof requestedVenueChangeSchema>;

export const dayChangeRequestQuerySchema = z.strictObject({
  requestId: id.optional(),
});

export const dayChangeSummarySchema = z.strictObject({
  id,
  bookingId: id,
  eventDayId: id,
  customerName: z.string(),
  eventType: z.string().nullable(),
  date,
  startsAt: instant.nullable(),
  endsAt: instant.nullable(),
  timeZone: z.string(),
  kind: z.enum(["cancel", "reschedule", "venue_change", "service_change"]),
  proposedDate: date.nullable(),
  status: z.enum(["pending", "approved", "declined", "closed"]),
  declineReason: z.string().nullable(),
  replacementDayId: id.nullable(),
  createdAt: instant,
  decidedAt: instant.nullable(),
});

// Read-only labels and prior values are resolved by the server, never accepted on writes.
const serviceDisplayValuesSchema = z.strictObject({
  requestedPax: z.int().positive().nullable().optional(),
  requestedHours: z.number().positive().nullable().optional(),
  addonQuantities: packageAddonChoicesSchema.optional(),
});

const serviceDisplaySchema = z.strictObject({
  name: z.string(),
  before: serviceDisplayValuesSchema.nullable(),
  after: serviceDisplayValuesSchema.nullable(),
});

const venueDisplayValue = z.strictObject({
  venueKind: z.enum([
    "included",
    "separate",
    "none",
    "customer_provided",
    "help_requested",
    "catalog",
  ]),
  venueId: id.nullable(),
  name: z.string().nullable(),
  customerVenue: customerVenueSchema.nullable(),
});

const venueDisplay = z.strictObject({
  before: venueDisplayValue,
  after: venueDisplayValue,
});

const venueDetailPayload = z.discriminatedUnion("venueKind", [
  z.strictObject({
    venueKind: z.literal("catalog"),
    venueId: id,
    display: venueDisplay,
  }),
  z.strictObject({
    venueKind: z.literal("customer_provided"),
    customerVenue: customerVenueSchema,
    display: venueDisplay,
  }),
]);

export const dayChangeDetailSchema = z.discriminatedUnion("kind", [
  dayChangeSummarySchema.extend({
    kind: z.literal("cancel"),
    payload: z.strictObject({}),
  }),
  dayChangeSummarySchema.extend({
    kind: z.literal("reschedule"),
    payload: z.strictObject({ proposedDate: date }),
  }),
  dayChangeSummarySchema.extend({
    kind: z.literal("venue_change"),
    payload: venueDetailPayload,
  }),
  dayChangeSummarySchema.extend({
    kind: z.literal("service_change"),
    payload: z
      .strictObject({
        changes: serviceChangesSchema,
        display: z.strictObject({
          changes: z
            .array(serviceDisplaySchema)
            .min(1)
            .max(MAX_BOOKING_ADDON_SERVICES),
        }),
      })
      .refine(
        ({ changes, display }) => changes.length === display.changes.length,
        "Each service change needs its own display",
      ),
  }),
]);

export type DayChangeSummary = z.infer<typeof dayChangeSummarySchema>;

export type DayChangeDetail = z.infer<typeof dayChangeDetailSchema>;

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
  kind: "cancel" | "reschedule" | "venue_change" | "service_change";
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

// Activate these intake schemas with the Wave 2 writers, not before them.
export const committedVenueDaysSchema = z
  .array(committedVenueDaySchema)
  .min(1)
  .max(366)
  .refine(uniqueDays, "Choose distinct dates and day IDs");

export const createVenueBookingRequestSchema =
  createBookingRequestSchema.extend({
    requestedDays: committedVenueDaysSchema,
  });

export const organizerVenueInquirySchema = organizerInquirySchema.extend({
  requestedDays: committedVenueDaysSchema,
});

export type CreateVenueBookingRequestInput = z.input<
  typeof createVenueBookingRequestSchema
>;

export type OrganizerVenueInquiryInput = z.input<
  typeof organizerVenueInquirySchema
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
