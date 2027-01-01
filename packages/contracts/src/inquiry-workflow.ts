import { z } from "zod";
import {
  bookingDraftFieldsSchema,
  requestedDaySchema,
} from "./booking-draft.js";
import {
  bookingEventDaySchema,
  dayChangeDeclineReasonSchema,
  inquiryTerminalStateSchema,
  venueChoiceSchema,
} from "./booking-requests.js";
import { MAX_BOOKING_REASON_LENGTH } from "./limits/booking-requests.js";

export const INQUIRY_WORKFLOW_LIMITS = {
  staffNote: 500,
  publicExplanation: 700,
  decisions: 700,
  nextAction: 200,
  location: 2048,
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

export const noInquiryPlanning = "No planning and quotations";

type PlanningDay = {
  packageId: string | null;
  venueId: string | null;
  services: readonly unknown[];
};

export function hasDayVenue(day: Pick<PlanningDay, "venueId">) {
  return day.venueId !== null;
}

export function inquiryPlanningScope(day: PlanningDay) {
  return {
    available:
      day.packageId !== null || hasDayVenue(day) || day.services.length > 0,
  };
}

const dayFields = requestedDaySchema.shape;

const eventDayId = z.uuid().toLowerCase();

const eventDayPlanFields = z.strictObject({
  date: dayFields.date,
  startsAt: dayFields.startsAt.unwrap(),
  endsAt: dayFields.endsAt.unwrap(),
  guestCount: dayFields.guestCount.unwrap(),
  venueId: dayFields.venueId.unwrap(),
  venueKind: dayFields.venueKind,
  /** Omit to keep the saved venue time or add-ons for the same listing. */
  venueMinutes: dayFields.venueMinutes,
  packageId: dayFields.packageId.unwrap(),
  packageAddons: dayFields.packageAddons,
  setup: dayFields.setup.unwrap(),
  notes: dayFields.notes.unwrap(),
  services: dayFields.services,
});

const validPlanTimes = ({
  startsAt,
  endsAt,
}: {
  startsAt: string | null;
  endsAt: string | null;
}) => !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt);

const planTimeError = { message: "End must be after start", path: ["endsAt"] };

const neutralEventDayPlanSchema = eventDayPlanFields.refine(
  validPlanTimes,
  planTimeError,
);

// The route switches to this schema when its writer supports venue arrangements.
const venuePlanFields = eventDayPlanFields.omit({
  venueId: true,
  venueKind: true,
});

export const eventDayVenuePlanSchema = z
  .discriminatedUnion("venueKind", [
    venuePlanFields.extend(venueChoiceSchema.options[0].shape),
    venuePlanFields.extend(venueChoiceSchema.options[1].shape),
    venuePlanFields.extend(venueChoiceSchema.options[2].shape),
    venuePlanFields.extend(venueChoiceSchema.options[3].shape),
  ])
  .refine(validPlanTimes, planTimeError)
  .refine(
    (day) =>
      (day.venueKind !== "customer_provided" &&
        day.venueKind !== "help_requested") ||
      day.venueMinutes == null,
    { message: "Venue time requires a catalog venue", path: ["venueMinutes"] },
  );

export const eventDayPlanSchema = z.union([
  eventDayVenuePlanSchema,
  neutralEventDayPlanSchema,
]);

export type EventDayVenuePlan = z.infer<typeof eventDayVenuePlanSchema>;

export type EventDayVenuePlanInput = z.input<typeof eventDayVenuePlanSchema>;

export const useLatestDaySelectionVersionSchema = z.strictObject({
  eventDayId,
  kind: z.enum(["package", "service", "venue"]),
  itemId: z.uuid().toLowerCase(),
  expectedDayUpdatedAt: z.iso.datetime({ offset: true }),
});

export type UseLatestDaySelectionVersionInput = z.infer<
  typeof useLatestDaySelectionVersionSchema
>;

export const inquiryClosureReasonSchema = z.enum([
  "date_unavailable",
  "client_declined",
  "no_response",
  "other",
]);

const consultationType = z.enum(["call", "visit"]);

const detailSchema = z.object({
  label: z.string(),
  value: z.string(),
  key: z.string().optional(),
});

const detailsSchema = z.array(detailSchema);

// The organizer confirms that a requested day can be delivered as planned.
// Editing the plan clears the confirmation.
export const eventDayDecisionSchema = z.object({
  eventDayId: z.uuid(),
  confirmedAt: z.iso.datetime().nullable(),
  confirmedBy: z.uuid().nullable(),
  // Why the day cannot be confirmed yet, such as a missing time.
  blockedReason: z.string().nullable(),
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
  timeZone,
  bookingTimeZone: timeZone,
  canManageDays: z.boolean(),
  days: z.array(bookingEventDaySchema),
  // One entry for each requested day.
  dayDecisions: z.array(eventDayDecisionSchema),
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

export const inquiryWorkflowActionSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("confirm_day"),
      eventDayId,
    }),
    z.strictObject({
      kind: z.literal("decline_day"),
      eventDayId,
      reason: dayChangeDeclineReasonSchema,
    }),
    z.strictObject({
      kind: z.literal("save_day"),
      eventDayId: eventDayId.nullable(),
      day: eventDayPlanSchema,
    }),
    z.strictObject({
      kind: z.literal("remove_day"),
      eventDayId,
    }),
    z.strictObject({
      kind: z.literal("postpone_day"),
      eventDayId,
    }),
    z.strictObject({
      kind: z.literal("cancel_day"),
      eventDayId,
    }),
    z.strictObject({
      kind: z.literal("move_day"),
      eventDayId,
      day: eventDayPlanSchema,
    }),
    z.strictObject({
      kind: z.literal("cancel_booking"),
      reason: text(MAX_BOOKING_REASON_LENGTH),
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
    if (
      action.kind === "move_day" &&
      (!action.day.startsAt || !action.day.endsAt)
    )
      ctx.addIssue({
        code: "custom",
        path: ["day"],
        message: "Enter the start and end times",
      });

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

export type EventDayPlan = z.infer<typeof eventDayPlanSchema>;

export type EventDayDecision = z.infer<typeof eventDayDecisionSchema>;

export type InquiryConsultation = z.infer<typeof inquiryConsultationSchema>;

export type InquiryWorkflowHistory = z.infer<
  typeof inquiryWorkflowHistorySchema
>;

export type InquiryWorkflowAction = z.infer<typeof inquiryWorkflowActionSchema>;

export type SaveInquiryWorkflow = z.infer<typeof saveInquiryWorkflowSchema>;
