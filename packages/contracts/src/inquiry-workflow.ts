import { z } from "zod";
import {
  bookingDraftFieldsSchema,
  reviewedServiceSchema,
} from "./booking-draft.js";
import { inquiryTerminalStateSchema } from "./booking-requests.js";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_BOOKING_REASON_LENGTH,
} from "./limits/booking-requests.js";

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

export const inquiryAgreedScopeSchema = z
  .strictObject({
    guestCount: z.number().int().positive().max(limits.guestCount).nullable(),
    commitments: text(limits.commitments).nullable(),
    packageName: text(limits.packageName).nullable(),
    budget: text(limits.budget).nullable(),
  })
  .partial();

// A submitted brief can contain many dates and services. Retain the full
// submitted scope for checks while keeping agreement edits bounded.
const submittedScopeSchema = inquiryAgreedScopeSchema.extend({
  timeZone: timeZone.nullable().optional(),
  services: z.string().nullable().optional(),
  venue: z.string().nullable().optional(),
  packageName: z.string().nullable().optional(),
  budget: z.string().nullable().optional(),
  guestCount: z.number().int().positive().nullable().optional(),
});

export const inquiryDayCheckGroups = [
  "date_and_crew",
  "venue_and_setup",
  "services",
] as const;

export type InquiryDayCheckGroup = (typeof inquiryDayCheckGroups)[number];

export const noInquiryPlanning = "No planning and quotations";

type PlanningService = { serviceId: string | null; name: string };

type PlanningVenue = {
  venueId: string | null;
  venueName: string | null;
  venueDetails: string | null;
};

export function hasDayVenue(day: PlanningVenue) {
  return Boolean(
    day.venueId || day.venueName?.trim() || day.venueDetails?.trim(),
  );
}

export function inquiryPlanningScope(
  hasPackage: boolean,
  hasVenuePreference: boolean,
  servicePreferences: readonly (PlanningService & { origin?: string })[],
  days: readonly (PlanningVenue & { services: readonly PlanningService[] })[],
) {
  const venueAssigned = days.some(hasDayVenue);

  const servicesAssigned = days.some(({ services }) => services.length > 0);

  const requestedServices = servicePreferences.some(({ origin }) => !origin);

  return {
    available:
      hasPackage ||
      hasVenuePreference ||
      venueAssigned ||
      requestedServices ||
      servicesAssigned,
    venuePending: hasVenuePreference && !venueAssigned,
    servicesPending: requestedServices && !servicesAssigned,
  };
}

export function applicableInquiryDayChecks(
  scope: ReturnType<typeof inquiryPlanningScope>,
  day: PlanningVenue & { services: readonly PlanningService[] },
): InquiryDayCheckGroup[] {
  if (!scope.available) return [];

  return inquiryDayCheckGroups.filter(
    (group) =>
      group === "date_and_crew" ||
      (group === "venue_and_setup" &&
        (hasDayVenue(day) || scope.venuePending)) ||
      (group === "services" &&
        (day.services.length > 0 || scope.servicesPending)),
  );
}

export const inquiryCheckGroupSchema = z.enum([
  ...inquiryDayCheckGroups,
  "budget",
]);

export const inquiryCheckStatusSchema = z.enum(["unchecked", "works", "issue"]);

export const eventDayStatusSchema = z.enum([
  "requested",
  "scheduled",
  "postponed",
  "moved",
  "cancelled",
]);

const publicDayServiceSchema = z.object({
  serviceId: z.uuid().nullable(),
  name: z.string(),
  hours: z.number().nullable(),
});

export const eventDayScopeSchema = z.object({
  id: z.uuid(),
  date,
  startsAt: z.iso.datetime({ offset: true }).nullable(),
  endsAt: z.iso.datetime({ offset: true }).nullable(),
  endDate: date.nullable(),
  venueId: z.uuid().nullable(),
  venueName: z.string().nullable(),
  venueDetails: z.string().nullable(),
  setup: z.string().nullable(),
  services: z.array(publicDayServiceSchema),
});

export const bookingEventDaySchema = eventDayScopeSchema.extend({
  status: eventDayStatusSchema,
  replacementEventDayId: z.uuid().nullable(),
});

const workingDaySchema = bookingEventDaySchema.extend({
  services: z.array(reviewedServiceSchema),
});

export const eventDayPlanSchema = z.strictObject({
  date,
  startsAt: eventDayScopeSchema.shape.startsAt,
  endsAt: eventDayScopeSchema.shape.endsAt,
  venueId: z.uuid().toLowerCase().nullable(),
  venueName: text(limits.venue).nullable(),
  venueDetails: text(limits.location).nullable(),
  setup: text(limits.setupWindow).nullable(),
  services: z
    .array(
      z.strictObject({
        id: z.uuid().toLowerCase().optional(),
        preferenceId: z.uuid().toLowerCase().optional(),
        serviceId: z.uuid().toLowerCase().nullable(),
        name: text(limits.services),
        hours: z.number().positive().max(MAX_BOOKING_ADDON_HOURS).nullable(),
        notes: text(limits.staffNote).nullable(),
      }),
    )
    .max(MAX_BOOKING_ADDON_SERVICES)
    .refine(
      (items) =>
        new Set(
          items.map(
            (item) => item.serviceId ?? `custom:${item.name.toLowerCase()}`,
          ),
        ).size === items.length,
      "Choose each service once per day",
    )
    .optional(),
});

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

export const inquiryCheckSchema = z.object({
  dayId: z.uuid().nullable(),
  group: inquiryCheckGroupSchema,
  status: inquiryCheckStatusSchema,
  note: z.string().nullable(),
  checkedBy: z.uuid().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  stale: z.boolean(),
  scope: detailsSchema,
  currentScope: detailsSchema.optional(),
  blockedReason: z.string().optional(),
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
  budgetRevision: z.string().regex(/^[0-9a-f]{64}$/),
  terminalState: inquiryTerminalStateSchema.nullable(),
  closedAt: z.iso.datetime().nullable(),
  confirmedAt: z.iso.datetime().nullable(),
  timeZone,
  bookingTimeZone: timeZone,
  canManageDays: z.boolean(),
  datesAreAlternatives: z.boolean(),
  planningAvailable: z.boolean(),
  hasPackage: z.boolean(),
  hasVenuePreference: z.boolean(),
  packageServices: z.array(reviewedServiceSchema),
  days: z.array(workingDaySchema),
  servicePreferences: z.array(reviewedServiceSchema),
  submittedScope: submittedScopeSchema,
  agreedDetails: inquiryAgreedScopeSchema,
  resolvedDetails: submittedScopeSchema,
  checks: z.array(inquiryCheckSchema),
  followUp: z
    .object({ action: z.string(), dueOn: date.nullable(), timeZone })
    .nullable(),
  consultations: z.array(inquiryConsultationSchema),
  history: z.array(inquiryWorkflowHistorySchema),
  historyNextCursor: z.number().int().positive().nullable(),
});

const note = text(limits.staffNote).nullable();

const successfulCheck = z.strictObject({ status: z.literal("works"), note });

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
      dayId: z.uuid().toLowerCase().nullable(),
      group: inquiryCheckGroupSchema,
      status: inquiryCheckStatusSchema,
      note,
      expectedBudgetRevision: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
    }),
    z.strictObject({
      kind: z.literal("save_day"),
      dayId: z.uuid().toLowerCase().nullable(),
      day: eventDayPlanSchema,
    }),
    z.strictObject({
      kind: z.literal("remove_day"),
      dayId: z.uuid().toLowerCase(),
    }),
    z.strictObject({
      kind: z.literal("set_date_options"),
      datesAreAlternatives: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("postpone_day"),
      dayId: z.uuid().toLowerCase(),
    }),
    z.strictObject({
      kind: z.literal("cancel_day"),
      dayId: z.uuid().toLowerCase(),
    }),
    z.strictObject({
      kind: z.literal("move_day"),
      dayId: z.uuid().toLowerCase(),
      day: eventDayPlanSchema,
      checks: z.strictObject({
        date_and_crew: successfulCheck,
        venue_and_setup: successfulCheck.optional(),
        services: successfulCheck.optional(),
      }),
    }),
    z.strictObject({
      kind: z.literal("cancel_booking"),
      reason: text(MAX_BOOKING_REASON_LENGTH),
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
    if (
      action.kind === "record_check" &&
      (action.group === "budget") !== (action.dayId === null)
    )
      ctx.addIssue({
        code: "custom",
        path: ["dayId"],
        message: "Select a day for a day check",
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

export type BookingEventDay = z.infer<typeof bookingEventDaySchema>;

export type EventDayPlan = z.infer<typeof eventDayPlanSchema>;

export type EventDayStatus = z.infer<typeof eventDayStatusSchema>;

export type InquirySubmittedScope = z.infer<typeof submittedScopeSchema>;

export type InquiryAgreedScope = z.infer<typeof inquiryAgreedScopeSchema>;

export type InquiryCheckGroup = z.infer<typeof inquiryCheckGroupSchema>;

export type InquiryCheck = z.infer<typeof inquiryCheckSchema>;

export type InquiryConsultation = z.infer<typeof inquiryConsultationSchema>;

export type InquiryWorkflowHistory = z.infer<
  typeof inquiryWorkflowHistorySchema
>;

export type InquiryWorkflowAction = z.infer<typeof inquiryWorkflowActionSchema>;

export type SaveInquiryWorkflow = z.infer<typeof saveInquiryWorkflowSchema>;
