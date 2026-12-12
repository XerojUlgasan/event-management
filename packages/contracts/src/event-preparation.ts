import { z } from "zod";

export const PREPARATION_LIMITS = {
  title: 200,
  description: 1000,
  notes: 1000,
} as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"), "Invalid text");

const instant = z.iso.datetime().refine((value) => !value.startsWith("0000-"));

const title = text(PREPARATION_LIMITS.title);

const notes = text(PREPARATION_LIMITS.notes).nullable();

const description = text(PREPARATION_LIMITS.description).nullable();

const id = z.uuid().toLowerCase();

const deadline = { dueAt: instant.nullable(), isRequired: z.boolean() };

const task = { task: title, notes, ...deadline };

const requirement = { requirement: title, description, notes, ...deadline };

const activity = {
  activity: title,
  description,
  scheduledAt: instant,
  eventDayId: id,
};

const item = { id, updatedAt: instant, isCustomerVisible: z.boolean() };

const existing = { id, expectedUpdatedAt: instant };

const visibility = { isCustomerVisible: z.boolean().optional() };

export const preparationActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("add_task"), ...task, ...visibility }),
  z.strictObject({
    kind: z.literal("edit_task"),
    ...existing,
    ...task,
    ...visibility,
  }),
  z.strictObject({
    kind: z.literal("set_task_completion"),
    ...existing,
    completed: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("set_completion"),
    ...existing,
    target: z.enum(["task", "requirement", "activity"]),
    completed: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("set_visibility"),
    ...existing,
    target: z.enum(["task", "requirement", "activity"]),
    isCustomerVisible: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("add_requirement"),
    ...requirement,
    ...visibility,
  }),
  z.strictObject({
    kind: z.literal("edit_requirement"),
    ...existing,
    ...requirement,
    ...visibility,
  }),
  z.strictObject({ kind: z.literal("mark_received"), ...existing }),
  z.strictObject({
    kind: z.literal("add_activity"),
    ...activity,
    ...visibility,
  }),
  z.strictObject({
    kind: z.literal("edit_activity"),
    ...existing,
    ...activity,
    ...visibility,
  }),
  z.strictObject({ kind: z.literal("complete_activity"), ...existing }),
  z.strictObject({ kind: z.literal("reopen_activity"), ...existing }),
]);

const timelineItem = z.object({ ...item, ...activity });

export const eventPreparationSchema = z.object({
  bookingId: id,
  eventType: z.string().nullable(),
  contactName: z.string().nullable(),
  timeZone: z.string(),
  days: z.array(
    z.object({ id, day: z.iso.date(), startsAt: instant, endsAt: instant }),
  ),
  tasks: z.array(
    z.object({ ...item, ...task, completedAt: instant.nullable() }),
  ),
  requirements: z.array(
    z.object({
      ...item,
      ...requirement,
      receivedAt: instant.nullable(),
    }),
  ),
  activities: z.array(
    z.discriminatedUnion("status", [
      timelineItem.extend({
        status: z.literal("pending"),
        finishedAt: z.null(),
      }),
      timelineItem.extend({
        status: z.literal("completed"),
        finishedAt: instant,
      }),
    ]),
  ),
});

export type EventPreparation = z.infer<typeof eventPreparationSchema>;

export type PreparationAction = z.infer<typeof preparationActionSchema>;

export const customerEventPreparationSchema = z.object({
  timeZone: z.string(),
  tasks: z.array(
    z.object({ task: title, ...deadline, completed: z.boolean() }),
  ),
  requirements: z.array(
    z.object({
      requirement: title,
      description,
      ...deadline,
      received: z.boolean(),
    }),
  ),
  activities: z.array(
    z.object({
      eventDay: z.iso.date(),
      scheduledAt: instant,
      activity: title,
      description,
    }),
  ),
});

export type CustomerEventPreparation = z.infer<
  typeof customerEventPreparationSchema
>;
