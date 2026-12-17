import { z } from "zod";
import { quotationSchema } from "./quotations.js";

const id = z.uuid().toLowerCase();

const taskSchema = z.strictObject({
  action: z.string().trim().min(1).max(500),
  dueOn: z.iso.date().nullable(),
});

export const confirmInquirySchema = z.strictObject({
  eventDayId: id,
  quotationId: id,
});

const confirmedDaySchema = z.strictObject({
  id,
  date: z.iso.date(),
  startsAt: z.iso.datetime({ offset: true }).nullable(),
  endsAt: z.iso.datetime({ offset: true }).nullable(),
  endDate: z.iso.date().nullable(),
  status: z.enum(["requested", "scheduled", "postponed", "moved", "cancelled"]),
});

export const confirmationStateSchema = z
  .strictObject({
    eventDayId: id,
    canConfirm: z.boolean(),
    readOnly: z.boolean(),
    blockers: z.array(
      z.strictObject({
        kind: z.enum(["day", "planning", "quote", "review"]),
        message: z.string(),
      }),
    ),
    currentQuote: quotationSchema.nullable(),
    brief: z
      .strictObject({
        confirmedAt: z.iso.datetime({ offset: true }),
        timeZone: z.string(),
        day: confirmedDaySchema,
        quotation: quotationSchema,
        tasks: z.array(taskSchema),
      })
      .nullable(),
  })
  .refine(
    ({ eventDayId, currentQuote, brief }) =>
      (!currentQuote ||
        (currentQuote.eventDayId === eventDayId &&
          currentQuote.status === "sent")) &&
      (!brief ||
        (brief.day.id === eventDayId &&
          brief.quotation.eventDayId === eventDayId)),
    "Quotation and brief must belong to the selected day",
  );

export type ConfirmationState = z.infer<typeof confirmationStateSchema>;

export type ConfirmInquiryInput = z.infer<typeof confirmInquirySchema>;
