import { z } from "zod";
import { bookingDraftFieldsSchema } from "./booking-draft.js";
import { inquiryTerminalStateSchema } from "./booking-requests.js";

export const INQUIRY_WORKFLOW_LIMITS = {
  staffNote: 500,
  publicExplanation: 700,
  decisions: 700,
  nextAction: 200,
  location: 2048,
  venue: 300,
  setupWindow: 300,
  commitments: 500,
  packageName: 200,
  services: 500,
  budget: 120,
  guestCount: 100_000,
} as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"), "Invalid text");

const date = z.iso.date().refine((value) => !value.startsWith("0000-"));

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const timeZone = bookingDraftFieldsSchema.shape.timeZone.unwrap();

const limits = INQUIRY_WORKFLOW_LIMITS;

const agreementFields = {
  eventDate: date.nullable(),
  startTime: clock.nullable(),
  endTime: clock.nullable(),
  venue: text(limits.venue).nullable(),
  guestCount: z.number().int().positive().max(limits.guestCount).nullable(),
  setupWindow: text(limits.setupWindow).nullable(),
  commitments: text(limits.commitments).nullable(),
  packageName: text(limits.packageName).nullable(),
  services: text(limits.services).nullable(),
  budget: text(limits.budget).nullable(),
};

export const inquiryAgreedScopeSchema = z
  .strictObject({
    ...agreementFields,
    timeZone: timeZone.nullable(),
  })
  .partial();

// A submitted brief can contain many dates and services. Retain the full
// submitted scope for checks while keeping agreement edits bounded.
const submittedScopeSchema = inquiryAgreedScopeSchema.extend({
  services: z.string().nullable().optional(),
  venue: z.string().nullable().optional(),
  packageName: z.string().nullable().optional(),
  budget: z.string().nullable().optional(),
  guestCount: z.number().int().positive().nullable().optional(),
});

export const inquiryCheckGroupSchema = z.enum([
  "date_and_crew",
  "venue_and_setup",
  "services_and_budget",
]);

export const inquiryCheckStatusSchema = z.enum(["unchecked", "works", "issue"]);

export const inquiryClosureReasonSchema = z.enum([
  "date_unavailable",
  "client_declined",
  "no_response",
  "other",
]);

const consultationType = z.enum(["call", "visit"]);

const detailSchema = z.object({ label: z.string(), value: z.string() });

const detailsSchema = z.array(detailSchema);

export const inquiryCheckSchema = z.object({
  group: inquiryCheckGroupSchema,
  status: inquiryCheckStatusSchema,
  note: z.string().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  stale: z.boolean(),
  scope: detailsSchema,
});

export const inquiryConsultationSchema = z.object({
  id: z.uuid(),
  kind: consultationType,
  date,
  time: clock,
  timeZone,
  location: z.string(),
  status: z.enum(["scheduled", "cancelled", "completed"]),
  decisions: z.string().nullable(),
});

export const inquiryWorkflowHistorySchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  summary: z.string(),
  note: z.string().nullable(),
  scope: detailsSchema,
});

export const inquiryWorkflowSchema = z.object({
  revision: z.number().int().nonnegative(),
  bookingRevision: z.iso.datetime(),
  terminalState: inquiryTerminalStateSchema.nullable(),
  closedAt: z.iso.datetime().nullable(),
  confirmedAt: z.iso.datetime().nullable(),
  timeZone,
  submittedScope: submittedScopeSchema,
  agreedDetails: inquiryAgreedScopeSchema,
  resolvedDetails: submittedScopeSchema,
  // Keep the original decision snapshot intact. A stale check also needs
  // the full schedule that the next decision will apply to.
  checks: z.array(
    inquiryCheckSchema.extend({ currentScope: detailsSchema.optional() }),
  ),
  followUp: z
    .object({ action: z.string(), dueOn: date.nullable(), timeZone })
    .nullable(),
  consultations: z.array(inquiryConsultationSchema),
  history: z.array(inquiryWorkflowHistorySchema),
  historyNextCursor: z.number().int().positive().nullable(),
});

const note = text(limits.staffNote).nullable();

const followUp = {
  action: text(limits.nextAction),
  dueOn: date,
};

const appointment = {
  type: consultationType,
  date,
  time: clock,
  location: text(limits.location),
};

const consultationId = z.uuid().toLowerCase();

const isMeetingLink = (value: string) => {
  if (!URL.canParse(value)) return false;

  const url = new URL(value);

  return (
    url.protocol === "https:" &&
    url.hostname.includes(".") &&
    !url.username &&
    !url.password &&
    !/\s/.test(value)
  );
};

const inquiryWorkflowActionSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("record_check"),
      group: inquiryCheckGroupSchema,
      status: inquiryCheckStatusSchema,
      note,
    }),
    z.strictObject({
      kind: z.literal("record_agreement"),
      scope: inquiryAgreedScopeSchema.refine(
        (scope) => Object.keys(scope).length > 0,
        "Enter an agreed detail",
      ),
    }),
    z.strictObject({ kind: z.literal("set_follow_up"), ...followUp }),
    z.strictObject({ kind: z.literal("complete_follow_up") }),
    z.strictObject({
      kind: z.literal("close"),
      reason: inquiryClosureReasonSchema,
      note,
      publicExplanation: text(limits.publicExplanation).nullable(),
    }),
    z.strictObject({
      kind: z.literal("schedule_consultation"),
      ...appointment,
    }),
    z.strictObject({
      kind: z.literal("reschedule_consultation"),
      consultationId,
      ...appointment,
    }),
    z.strictObject({
      kind: z.literal("cancel_consultation"),
      consultationId,
    }),
    z.strictObject({
      kind: z.literal("record_consultation_outcome"),
      consultationId,
      decisions: text(limits.decisions),
      nextAction: followUp.action,
      dueOn: date.nullable(),
    }),
  ])
  .superRefine((action, ctx) => {
    if (action.kind === "close" && action.reason === "other" && !action.note)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Enter a staff note for Other",
      });

    if (
      action.kind !== "schedule_consultation" &&
      action.kind !== "reschedule_consultation"
    )
      return;

    if (action.type === "call" && !isMeetingLink(action.location))
      ctx.addIssue({
        code: "custom",
        path: ["location"],
        message: "Enter a valid HTTPS meeting link",
      });

    if (
      action.type === "visit" &&
      (action.location.length < 5 ||
        /^[a-z][a-z\d+.-]*:/i.test(action.location) ||
        !/\p{L}/u.test(action.location))
    )
      ctx.addIssue({
        code: "custom",
        path: ["location"],
        message: "Enter the physical address for the site visit",
      });
  });

export const saveInquiryWorkflowSchema = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.number().int().nonnegative().max(2_147_483_647),
  expectedBookingRevision: z.iso.datetime().optional(),
  action: inquiryWorkflowActionSchema,
});

export type InquiryWorkflow = z.infer<typeof inquiryWorkflowSchema>;

export type InquiryAgreedScope = z.infer<typeof inquiryAgreedScopeSchema>;

export type InquiryCheckGroup = z.infer<typeof inquiryCheckGroupSchema>;

export type InquiryCheck = z.infer<typeof inquiryCheckSchema>;

export type InquiryConsultation = z.infer<typeof inquiryConsultationSchema>;

export type InquiryWorkflowHistory = z.infer<
  typeof inquiryWorkflowHistorySchema
>;

export type InquiryWorkflowAction = z.infer<typeof inquiryWorkflowActionSchema>;

export type SaveInquiryWorkflow = z.infer<typeof saveInquiryWorkflowSchema>;
