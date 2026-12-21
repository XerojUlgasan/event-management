import { bookingStatusSchema } from "@event-management/contracts/booking-requests";
import { MAX_BOOKING_REASON_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { z } from "@hono/zod-openapi";

export const statusSchema = bookingStatusSchema;

export const requestedDateSchema = z.iso
  .date()
  .refine((value) => !value.startsWith("0000-"), "Invalid date");

export const requestedDaySchema = z
  .object({
    date: requestedDateSchema,
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
  .refine(
    (value) => (value.startsAt === null) === (value.endsAt === null),
    "Start and end are required together",
  );

export const requestedDayResponseSchema = z.object({
  id: z.uuid(),
  date: requestedDateSchema,
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
});

export const durationModeSchema = z.enum(["one_day", "multi_day"]);

export { createBookingRequestSchema as createSchema } from "@event-management/contracts/booking-requests";
import { createBookingRequestSchema } from "@event-management/contracts/booking-requests";

export const saveRequestedDayTimesSchema = z
  .object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export const requestedDayParams = z.object({
  id: z.uuid().toLowerCase(),
  eventDayId: z.uuid().toLowerCase(),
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

export { bookingRequestSchema as bookingSchema } from "@event-management/contracts/booking-requests";

export type CreateInput = z.infer<typeof createBookingRequestSchema>;

export type Status = z.infer<typeof statusSchema>;
