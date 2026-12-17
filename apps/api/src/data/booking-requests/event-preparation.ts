import { sql, type Kysely, type NotNull } from "kysely";
import type { DB } from "../../db/types.js";

export const eventPreparationEligible = sql<boolean>`(
  b.status NOT IN ('cancelled', 'declined') AND EXISTS (
    SELECT 1 FROM event_days AS scheduled_day
    WHERE scheduled_day.booking_request_id = b.id AND scheduled_day.status = 'scheduled'
  )
)`;

export type PreparationTarget = { organizerId: string; bookingId: string };

function selectEligiblePreparationBooking(db: Kysely<DB>) {
  return db
    .selectFrom("booking_requests as b")
    .select([
      "b.id as bookingId",
      "b.event_type as eventType",
      "b.time_zone as timeZone",
    ])
    .where("b.submitted_at", "is not", null)
    .where(eventPreparationEligible)
    .$narrowType<{ timeZone: NotNull }>();
}

export function selectPreparationBooking(
  db: Kysely<DB>,
  { organizerId, bookingId }: PreparationTarget,
) {
  return selectEligiblePreparationBooking(db)
    .select("b.contact_name as contactName")
    .where("b.organizer_id", "=", organizerId)
    .where("b.id", "=", bookingId);
}

export function selectStaffTimelineDay(db: Kysely<DB>, token: string) {
  return selectEligiblePreparationBooking(db)
    .innerJoin("event_days as day", "day.booking_request_id", "b.id")
    .where("day.staff_link_token", "=", token)
    .where("day.status", "=", "scheduled")
    .select([
      "day.id",
      sql<string>`day.event_date::text`.as("day"),
      "day.starts_at",
      "day.ends_at",
    ])
    .$narrowType<{ starts_at: NotNull; ends_at: NotNull }>();
}

export function selectPreparationTasks(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_checklist_items")
    .where("booking_id", "=", bookingId);
}

export function selectPreparationRequirements(
  db: Kysely<DB>,
  bookingId: string,
) {
  return db
    .selectFrom("event_customer_requirements")
    .where("booking_id", "=", bookingId);
}

export function selectPreparationDays(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_days")
    .where("booking_request_id", "=", bookingId)
    .select(["id", sql<string>`event_date::text`.as("day"), "status"]);
}

export function selectStaffLinkDay(
  db: Kysely<DB>,
  bookingId: string,
  eventDayId: string,
) {
  return db
    .selectFrom("event_days")
    .where("booking_request_id", "=", bookingId)
    .where("id", "=", eventDayId)
    .where("status", "=", "scheduled")
    .select(["id", "staff_link_token"]);
}

export function selectPreparationActivities(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_timeline_items as item")
    .innerJoin("event_days as day", "day.id", "item.event_day_id")
    .where("day.booking_request_id", "=", bookingId);
}

const timelineActivityColumns = [
  "item.id",
  "item.activity",
  "item.scheduled_at as scheduledAt",
  "item.finished_at as finishedAt",
  "item.status",
  "item.updated_at as updatedAt",
] as const;

function serializeActivity<
  T extends { scheduledAt: Date; finishedAt: Date | null; updatedAt: Date },
>({ scheduledAt, finishedAt, updatedAt, ...activity }: T) {
  return {
    ...activity,
    scheduledAt: scheduledAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
    updatedAt: updatedAt.toISOString(),
  };
}

export function selectStaffTimelineActivities(
  db: Kysely<DB>,
  eventDayId: string,
) {
  return db
    .selectFrom("event_timeline_items as item")
    .where("item.event_day_id", "=", eventDayId)
    .select(timelineActivityColumns);
}

export async function loadStaffTimelineActivities(
  db: Kysely<DB>,
  eventDayId: string,
) {
  const activities = await selectStaffTimelineActivities(db, eventDayId)
    .orderBy("item.scheduled_at")
    .orderBy("item.id")
    .execute();

  return activities.map(serializeActivity);
}

export async function loadPreparationData(db: Kysely<DB>, bookingId: string) {
  const days = await selectPreparationDays(db, bookingId)
    .where("status", "=", "scheduled")
    .select([
      "starts_at as startsAt",
      "ends_at as endsAt",
      sql<boolean>`staff_link_token is not null`.as("hasStaffLink"),
    ])
    .$narrowType<{ startsAt: NotNull; endsAt: NotNull }>()
    .orderBy("event_date")
    .orderBy("starts_at")
    .orderBy("id")
    .execute();

  const tasks = await selectPreparationTasks(db, bookingId)
    .select([
      "id",
      "is_customer_visible as isCustomerVisible",
      "task",
      "notes",
      "due_at as dueAt",
      "is_required as isRequired",
      "completed_at as completedAt",
      "updated_at as updatedAt",
    ])
    .orderBy("due_at", (order) => order.asc().nullsLast())
    .orderBy("id")
    .execute();

  const requirements = await selectPreparationRequirements(db, bookingId)
    .select([
      "id",
      "is_customer_visible as isCustomerVisible",
      "requirement",
      "description",
      "notes",
      "due_at as dueAt",
      "is_required as isRequired",
      "received_at as receivedAt",
      "updated_at as updatedAt",
    ])
    .orderBy("due_at", (order) => order.asc().nullsLast())
    .orderBy("id")
    .execute();

  const activities = await selectPreparationActivities(db, bookingId)
    .where("day.status", "=", "scheduled")
    .select([
      ...timelineActivityColumns,
      "item.is_customer_visible as isCustomerVisible",
      "item.event_day_id as eventDayId",
      "item.description",
    ])
    .orderBy("day.event_date")
    .orderBy("item.scheduled_at")
    .orderBy("item.id")
    .execute();

  return {
    days: days.map(({ id, day, startsAt, endsAt, hasStaffLink }) => ({
      id,
      day,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      hasStaffLink,
    })),
    tasks: tasks.map(({ dueAt, completedAt, updatedAt, ...task }) => ({
      ...task,
      dueAt: dueAt?.toISOString() ?? null,
      completedAt: completedAt?.toISOString() ?? null,
      updatedAt: updatedAt.toISOString(),
    })),
    requirements: requirements.map(
      ({ dueAt, receivedAt, updatedAt, ...requirement }) => ({
        ...requirement,
        dueAt: dueAt?.toISOString() ?? null,
        receivedAt: receivedAt?.toISOString() ?? null,
        updatedAt: updatedAt.toISOString(),
      }),
    ),
    activities: activities.map(serializeActivity),
  };
}
