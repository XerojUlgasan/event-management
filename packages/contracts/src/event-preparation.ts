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

const item = { id, updatedAt: instant };

const existing = { id, expectedUpdatedAt: instant };

const completion = { ...existing, completed: z.boolean() };

export const staffTimelineCompletionSchema = z.strictObject(completion);

export const staffLinkActionSchema = z.strictObject({
  action: z.enum(["create", "copy", "replace", "delete"]),
});

export const staffLinkResultSchema = z.object({ url: z.url().nullable() });

export const preparationActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("add_task"), ...task }),
  z.strictObject({ kind: z.literal("edit_task"), ...existing, ...task }),
  z.strictObject({
    kind: z.literal("set_task_completion"),
    ...existing,
    completed: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("set_completion"),
    ...completion,
    target: z.enum(["task", "requirement", "activity"]),
  }),
  z.strictObject({ kind: z.literal("add_requirement"), ...requirement }),
  z.strictObject({
    kind: z.literal("edit_requirement"),
    ...existing,
    ...requirement,
  }),
  z.strictObject({ kind: z.literal("mark_received"), ...existing }),
  z.strictObject({ kind: z.literal("add_activity"), ...activity }),
  z.strictObject({
    kind: z.literal("edit_activity"),
    ...existing,
    ...activity,
  }),
  z.strictObject({ kind: z.literal("complete_activity"), ...existing }),
  z.strictObject({ kind: z.literal("reopen_activity"), ...existing }),
]);

const timelineItem = z.object({
  ...item,
  activity: title,
  scheduledAt: instant,
});

const pending = { status: z.literal("pending"), finishedAt: z.null() };

const completed = { status: z.literal("completed"), finishedAt: instant };

const daySchedule = { day: z.iso.date(), startsAt: instant, endsAt: instant };

export const staffTimelineActivitySchema = z.discriminatedUnion("status", [
  timelineItem.extend(pending),
  timelineItem.extend(completed),
]);

export const staffTimelineSchema = z.object({
  eventType: z.string().nullable(),
  timeZone: z.string(),
  ...daySchedule,
  activities: z.array(staffTimelineActivitySchema),
});

const privateTimelineItem = timelineItem.extend({
  description,
  eventDayId: id,
});

export const eventPreparationSchema = z.object({
  bookingId: id,
  eventType: z.string().nullable(),
  contactName: z.string().nullable(),
  timeZone: z.string(),
  days: z.array(z.object({ id, ...daySchedule, hasStaffLink: z.boolean() })),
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
      privateTimelineItem.extend(pending),
      privateTimelineItem.extend(completed),
    ]),
  ),
});

export type EventPreparation = z.infer<typeof eventPreparationSchema>;

export type PreparationAction = z.infer<typeof preparationActionSchema>;

export type StaffLinkAction = z.infer<typeof staffLinkActionSchema>["action"];

export type StaffLinkResult = z.infer<typeof staffLinkResultSchema>;

export type StaffTimeline = z.infer<typeof staffTimelineSchema>;

export type StaffTimelineCompletion = z.infer<
  typeof staffTimelineCompletionSchema
>;
