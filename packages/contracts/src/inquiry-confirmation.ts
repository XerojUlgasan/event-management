import { z } from "zod";
import {
  bookingEventDaySchema,
  eventDayScopeSchema,
} from "./inquiry-workflow.js";

export const eventScopeSchema = z.object({
  eventType: z.string(),
  days: z.array(eventDayScopeSchema),
  timeZone: z.string(),
  guestCount: z.number().int().nullable(),
  packageName: z.string().nullable(),
  requestedVenue: z.string().nullable().optional(),
  requestedServices: z
    .array(
      z.object({
        serviceId: z.uuid().nullable(),
        name: z.string(),
        hours: z.number().nullable(),
      }),
    )
    .optional(),
  agreedPackageName: z.string().nullable().optional(),
  budget: z.string().nullable().optional(),
  services: z.array(z.string()),
  commitments: z.string().nullable(),
  terms: z.string().nullable(),
});

export type EventScope = z.infer<typeof eventScopeSchema>;

const taskSchema = z.strictObject({
  action: z.string().trim().min(1).max(500),
  dueOn: z.iso.date().nullable(),
});

const budgetRevision = z.string().regex(/^[0-9a-f]{64}$/);

export const confirmInquirySchema = z.strictObject({
  quotationId: z.uuid().toLowerCase(),
  budgetRevision,
});

export const saveInquiryBudgetReviewSchema = confirmInquirySchema.extend({
  reviewed: z.boolean(),
});

const issuedQuoteSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  currency: z.string(),
  totalMinor: z.number().int(),
  baseMinor: z.number().int(),
  items: z.array(
    z.object({
      description: z.string(),
      amountMinor: z.number().int().nullable(),
      direction: z.enum(["add", "deduct"]),
      eventDayId: z.uuid().nullable().optional(),
      eventDayIds: z.array(z.uuid()).optional(),
      type: z.enum(["package", "venue", "service", "adjustment"]).optional(),
    }),
  ),
  scope: eventScopeSchema.nullable(),
});

export const confirmationStateSchema = z.object({
  canConfirm: z.boolean(),
  readOnly: z.boolean(),
  dayCount: z.number().int().nonnegative(),
  blockers: z.array(
    z.union([
      z.object({
        kind: z.literal("day"),
        dayId: z.uuid(),
        date: z.iso.date(),
        message: z.string(),
      }),
      z.object({ kind: z.enum(["planning", "quote"]), message: z.string() }),
    ]),
  ),
  currentQuote: issuedQuoteSchema.nullable(),
  budget: z.object({
    agreed: z.string().nullable(),
    reviewed: z.boolean(),
    revision: budgetRevision,
  }),
  brief: z
    .object({
      confirmedAt: z.string(),
      timeZone: z.string(),
      days: bookingEventDaySchema
        .pick({
          id: true,
          date: true,
          startsAt: true,
          endsAt: true,
          endDate: true,
          status: true,
        })
        .array(),
      quotation: issuedQuoteSchema,
      tasks: z.array(taskSchema),
    })
    .nullable(),
});

export type ConfirmationState = z.infer<typeof confirmationStateSchema>;

export type ConfirmInquiryInput = z.infer<typeof confirmInquirySchema>;

export type SaveInquiryBudgetReviewInput = z.infer<
  typeof saveInquiryBudgetReviewSchema
>;
