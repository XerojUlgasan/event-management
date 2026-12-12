import { sql, type Kysely, type NotNull } from "kysely";
import type { DB } from "../../db/types.js";

export const eventPreparationEligible = sql<boolean>`(
  b.status = 'accepted' or exists (
    select 1 from inquiry_event_briefs as brief
    where brief.booking_request_id = b.id and brief.organizer_id = b.organizer_id
  )
)`;

export type PreparationTarget = { organizerId: string; bookingId: string };

export function selectPreparationBooking(
  db: Kysely<DB>,
  { organizerId, bookingId }: PreparationTarget,
) {
  return db
    .selectFrom("booking_requests as b")
    .select([
      "b.id as bookingId",
      "b.event_type as eventType",
      "b.time_zone as timeZone",
      sql<string | null>`b.inquiry_details #>> '{contact,name}'`.as(
        "contactName",
      ),
    ])
    .where("b.organizer_id", "=", organizerId)
    .where("b.id", "=", bookingId)
    .where("b.submitted_at", "is not", null)
    .where(eventPreparationEligible)
    .$narrowType<{ timeZone: NotNull }>();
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
    .select(["id", sql<string>`day::text`.as("day"), "status"]);
}

export function selectPreparationActivities(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_timeline_items as item")
    .innerJoin("event_days as day", "day.id", "item.event_day_id")
    .where("day.booking_request_id", "=", bookingId);
}

export async function loadPreparationData(db: Kysely<DB>, bookingId: string) {
  const days = await selectPreparationDays(db, bookingId)
    .where("status", "=", "scheduled")
    .select(["starts_at as startsAt", "ends_at as endsAt"])
    .$narrowType<{ startsAt: NotNull; endsAt: NotNull }>()
    .orderBy("day")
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
      "item.id",
      "item.is_customer_visible as isCustomerVisible",
      "item.event_day_id as eventDayId",
      "item.activity",
      "item.description",
      "item.scheduled_at as scheduledAt",
      "item.finished_at as finishedAt",
      "item.status",
      "item.updated_at as updatedAt",
    ])
    .orderBy("day.day")
    .orderBy("item.scheduled_at")
    .orderBy("item.id")
    .execute();

  return {
    days: days.map(({ id, day, startsAt, endsAt }) => ({
      id,
      day,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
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
    activities: activities.map(
      ({ scheduledAt, finishedAt, updatedAt, ...activity }) => ({
        ...activity,
        scheduledAt: scheduledAt.toISOString(),
        finishedAt: finishedAt?.toISOString() ?? null,
        updatedAt: updatedAt.toISOString(),
      }),
    ),
  };
}
