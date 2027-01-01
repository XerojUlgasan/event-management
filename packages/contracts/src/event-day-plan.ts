import { z } from "zod";
import { requestedDaySchema, venueChoiceSchema } from "./booking-draft.js";

const dayFields = requestedDaySchema.shape;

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

export type EventDayPlan = z.infer<typeof eventDayPlanSchema>;
