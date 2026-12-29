import { z } from "zod";
import {
  acknowledgedDailyCapacitySchema,
  dailyCapacityAdvisorySchema,
} from "./daily-capacity.js";
import { bookingQuotationSchema } from "./quotations.js";

const id = z.uuid().toLowerCase();

const taskSchema = z.strictObject({
  action: z.string().trim().min(1).max(500),
  dueOn: z.iso.date().nullable(),
});

// Confirms the whole booking against one accepted quotation version.
export const confirmInquirySchema = z.strictObject({
  quotationId: id,
  acknowledgedDailyCapacity: acknowledgedDailyCapacitySchema.optional(),
});

export const confirmationStateSchema = z
  .strictObject({
    bookingRequestId: id,
    timeZone: z.string(),
    canConfirm: z.boolean(),
    // The booking is closed, or every open day is already on this version.
    readOnly: z.boolean(),
    blockers: z.array(
      z.strictObject({
        kind: z.enum(["day", "planning", "quote", "review", "payment"]),
        eventDayId: id.nullable(),
        message: z.string(),
      }),
    ),
    // Latest sent version, whether or not the customer has answered it.
    currentQuotation: bookingQuotationSchema.nullable(),
    // Organizer-only daily-limit totals for the venues/dates this
    // confirmation would schedule. Empty when no affected venue has a limit.
    dailyCapacity: z.array(dailyCapacityAdvisorySchema).default([]),
    // Version the scheduled days are currently held to.
    confirmed: z
      .strictObject({
        confirmedAt: z.iso.datetime({ offset: true }),
        quotation: bookingQuotationSchema,
        tasks: z.array(taskSchema),
      })
      .nullable(),
  })
  .refine(
    ({ bookingRequestId, currentQuotation, confirmed }) =>
      (!currentQuotation ||
        (currentQuotation.bookingRequestId === bookingRequestId &&
          currentQuotation.status === "sent")) &&
      (!confirmed || confirmed.quotation.bookingRequestId === bookingRequestId),
    "Quotations must belong to the selected booking",
  )
  .refine(
    ({ canConfirm, readOnly, blockers, currentQuotation }) =>
      !canConfirm ||
      (!readOnly &&
        blockers.length === 0 &&
        currentQuotation?.customerResponse === "accepted"),
    {
      message: "Confirmation requires an accepted quotation and no blockers",
      path: ["canConfirm"],
    },
  );

export type ConfirmationState = z.infer<typeof confirmationStateSchema>;

export type ConfirmInquiryInput = z.infer<typeof confirmInquirySchema>;
