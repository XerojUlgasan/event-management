import {
  reviewedServiceSchema,
  phoneNumberSchema,
} from "@event-management/contracts/booking-draft";
import {
  bookingStatusSchema,
  salesMilestoneSchema,
} from "@event-management/contracts/booking-requests";
import {
  inquiryAgreedScopeSchema,
  inquiryWorkflowSchema,
} from "@event-management/contracts/inquiry-workflow";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_EVENT_TYPE_LENGTH,
  MAX_TIME_ZONE_LENGTH,
  MAX_CONTACT_NAME_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_BOOKING_REASON_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { z } from "@hono/zod-openapi";
import { priceSchema } from "../packages/schemas.js";

const text = (max: number) => z.string().trim().min(1).max(max);

export const statusSchema = bookingStatusSchema;

export const requestedDateSchema = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"), "Invalid date");

export const requestedDaySchema = z
  .object({
    date: requestedDateSchema,
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    eventDayId: z.string().uuid().optional(),
  })
  .strict()
  .refine(
    (value) => (value.startsAt === null) === (value.endsAt === null),
    "Start and end are required together",
  );

export const requestedDayResponseSchema = requestedDaySchema.safeExtend({
  operationalSchedule: z
    .object({
      id: z.string().uuid(),
      day: z.string(),
      startsAt: z.string(),
      endsAt: z.string(),
      timeZone: z.string(),
      status: z.string(),
    })
    .nullable(),
});

export const durationModeSchema = z.enum(["one_day", "multi_day"]);

export const createSchema = z
  .object({
    packageId: z.string().uuid().nullable().optional(),
    conversationId: z.string().uuid().optional(),
    packageUpdatedAt: z.string().datetime().optional(),
    requestedAddons: z
      .array(
        z
          .object({
            serviceId: z.string().uuid().toLowerCase(),
            serviceUpdatedAt: z.string().datetime(),
            hours: z.number().int().min(0).max(MAX_BOOKING_ADDON_HOURS),
          })
          .strict(),
      )
      .max(MAX_BOOKING_ADDON_SERVICES)
      .optional(),
    eventType: text(MAX_EVENT_TYPE_LENGTH),
    dateFlexible: z.boolean().optional(),
    datePreference: text(MAX_PREFERRED_VENUE_LOCATION_LENGTH).optional(),
    requestedDays: z
      .array(z.object({ date: requestedDateSchema }).strict())
      .max(366),
    timeZone: text(MAX_TIME_ZONE_LENGTH).refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });

        return true;
      } catch {
        return false;
      }
    }, "Invalid time zone"),
    guestCount: z
      .number()
      .int()
      .positive()
      .max(2147483647)
      .nullable()
      .optional(),
    contactName: text(MAX_CONTACT_NAME_LENGTH),
    phoneNumber: phoneNumberSchema,
    preferredVenueLocation: text(MAX_PREFERRED_VENUE_LOCATION_LENGTH)
      .nullable()
      .optional(),
    specialRequests: z
      .string()
      .trim()
      .max(MAX_SPECIAL_REQUESTS_LENGTH)
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const serviceIds = new Set<string>();
    value.requestedAddons?.forEach((addon, index) => {
      if (serviceIds.has(addon.serviceId))
        ctx.addIssue({
          code: "custom",
          message: "Choose each service only once",
          path: ["requestedAddons", index, "serviceId"],
        });

      serviceIds.add(addon.serviceId);
    });

    if (value.dateFlexible && value.requestedDays.length)
      ctx.addIssue({
        code: "custom",
        message: "Choose specific dates or a flexible date",
        path: ["requestedDays"],
      });

    const dates = new Set<string>();
    value.requestedDays.forEach((day, index) => {
      if (dates.has(day.date))
        ctx.addIssue({
          code: "custom",
          message: "Choose distinct dates",
          path: ["requestedDays", index, "date"],
        });

      dates.add(day.date);
    });
  });

export const saveRequestedDayTimesSchema = z
  .object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export const requestedDayParams = z.object({
  id: z.string().uuid(),
  date: requestedDateSchema,
});

export type SaveRequestedDayTimesInput = z.infer<
  typeof saveRequestedDayTimesSchema
>;

export const updateStatusSchema = z
  .object({
    status: statusSchema,
    reason: z
      .string()
      .trim()
      .max(MAX_BOOKING_REASON_LENGTH)
      .nullable()
      .optional()
      .describe("Required for needs_details, declined, and cancelled"),
  })
  .refine(
    (value) =>
      !["needs_details", "declined", "cancelled"].includes(value.status) ||
      Boolean(value.reason),
    { message: "A reason is required for this status", path: ["reason"] },
  );

export const cancelSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "A cancellation reason is required")
    .max(MAX_BOOKING_REASON_LENGTH),
});

export const idParams = z.object({ id: z.string().uuid() });

export const bookingSchema = z.object({
  organizerId: z.uuid(),
  salesMilestone: salesMilestoneSchema.nullable(),
  id: z.string().uuid(),
  reference: z.string(),
  organizerName: z.string().nullable(),
  customerId: z.string().uuid(),
  packageId: z.string().uuid().nullable(),
  packagePrice: priceSchema.nullable(),
  packageMaxGuests: z.number().int().positive().nullable(),
  packageName: z.string().nullable(),
  eventType: z.string(),
  inquiryDetails: inquiryDetailsSchema,
  agreedDetails: inquiryAgreedScopeSchema,
  resolvedDetails: inquiryWorkflowSchema.shape.submittedScope,
  timeZone: z.string(),
  durationHours: z.number().nonnegative().nullable(),
  requestedDays: z.array(requestedDayResponseSchema).min(1).nullable(),
  durationMode: durationModeSchema.nullable(),
  requestedDayCount: z.number().int().positive().nullable(),
  requestedServices: z.array(reviewedServiceSchema),
  status: statusSchema,
  exceedsGuestCapacity: z.boolean(),
  submittedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type CreateInput = z.infer<typeof createSchema>;

export type Status = z.infer<typeof statusSchema>;
