import { z } from "zod";

export const confirmationRuleSchema = z.object({
  authority: z.enum(["owner", "owner_or_admin"]),
  evidencePrompt: z.string().trim().min(1).max(500),
});

export const saveConfirmationRuleSchema = z.strictObject({
  expectedRevision: z.uuid().nullable(),
  rule: confirmationRuleSchema.nullable(),
});

export const eventScopeSchema = z.object({
  eventType: z.string(),
  dates: z.array(z.string()),
  // Versions issued before per-day schedules only have dates and event-wide times.
  dayTimes: z
    .array(
      z.object({
        date: z.string(),
        startTime: z.string().nullable(),
        endTime: z.string().nullable(),
        endDate: z.iso.date().optional(),
      }),
    )
    .optional(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  timeZone: z.string().nullable(),
  guestCount: z.number().int().nullable(),
  venue: z.string().nullable(),
  packageName: z.string(),
  agreedPackageName: z.string().nullable().optional(),
  agreedServices: z.string().nullable().optional(),
  requestedServices: z.string().nullable().optional(),
  budget: z.string().nullable().optional(),
  services: z.array(z.string()),
  setupWindow: z.string().nullable(),
  commitments: z.string().nullable(),
  terms: z.string().nullable(),
});

export type EventScope = z.infer<typeof eventScopeSchema>;

const taskSchema = z.strictObject({
  action: z.string().trim().min(1).max(500),
  dueOn: z.iso.date().nullable(),
});

export const confirmInquirySchema = z.strictObject({
  quotationId: z.uuid(),
  ruleRevision: z.uuid(),
  evidence: z.string().trim().min(1).max(2000),
  tasks: z.array(taskSchema).max(30),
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
    }),
  ),
  scope: eventScopeSchema.nullable(),
});

export const confirmationStateSchema = z.object({
  rule: confirmationRuleSchema.nullable(),
  ruleRevision: z.uuid().nullable(),
  canManageRule: z.boolean(),
  canConfirm: z.boolean(),
  currentQuote: issuedQuoteSchema.nullable(),
  brief: z
    .object({
      confirmedAt: z.string(),
      evidence: z.string(),
      quotation: issuedQuoteSchema,
      tasks: z.array(taskSchema),
    })
    .nullable(),
});

export type ConfirmationRule = z.infer<typeof confirmationRuleSchema>;

export type ConfirmationState = z.infer<typeof confirmationStateSchema>;

export type ConfirmInquiryInput = z.infer<typeof confirmInquirySchema>;

export type SaveConfirmationRuleInput = z.infer<
  typeof saveConfirmationRuleSchema
>;
