import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  eventPreparationSchema,
  type EventPreparation,
  type PreparationAction,
} from "@event-management/contracts/event-preparation";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  loadPreparationData,
  selectPreparationActivities,
  selectPreparationBooking,
  selectPreparationDays,
  selectPreparationRequirements,
  selectPreparationTasks,
  type PreparationTarget,
} from "../../data/booking-requests/event-preparation.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";

type Booking = Pick<
  EventPreparation,
  "bookingId" | "eventType" | "timeZone" | "contactName"
>;

const bookingNotFound = serviceError("Confirmed booking not found", 404);

const stale = serviceError("This item changed. Reload and try again.", 409);

const now = sql<Date>`clock_timestamp()`;

// The browser round-trips milliseconds. Every edit must advance that value.
const nextUpdatedAt = sql<Date>`greatest(
  date_trunc('milliseconds', clock_timestamp()),
  updated_at + interval '1 millisecond'
)`;

async function readPreparation(db: Kysely<DB>, booking: Booking) {
  return eventPreparationSchema.parse({
    ...booking,
    ...(await loadPreparationData(db, booking.bookingId)),
  });
}

export function getEventPreparation(db: Kysely<DB>, target: PreparationTarget) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await selectPreparationBooking(
        trx,
        target,
      ).executeTakeFirst();

      return booking ? readPreparation(trx, booking) : bookingNotFound;
    });
}

type TaskAction = Extract<
  PreparationAction,
  { kind: "add_task" | "edit_task" | "set_task_completion" }
>;

type RequirementAction = Extract<
  PreparationAction,
  { kind: "add_requirement" | "edit_requirement" | "mark_received" }
>;

type ActivityAction = Exclude<
  PreparationAction,
  TaskAction | RequirementAction
>;

function deadline(action: { dueAt: string | null; isRequired: boolean }) {
  return {
    due_at: action.dueAt === null ? null : new Date(action.dueAt),
    is_required: action.isRequired,
  };
}

async function saveTask(
  trx: Transaction<DB>,
  bookingId: string,
  action: TaskAction,
) {
  if (action.kind === "add_task") {
    await trx
      .insertInto("event_checklist_items")
      .values({
        booking_id: bookingId,
        task: action.task,
        notes: action.notes,
        ...deadline(action),
      })
      .execute();

    return;
  }

  const current = await selectPreparationTasks(trx, bookingId)
    .where("id", "=", action.id)
    .select(["updated_at", "completed_at"])
    .executeTakeFirst();

  if (!current) return serviceError("Checklist item not found", 404);

  if (current.updated_at.toISOString() !== action.expectedUpdatedAt)
    return stale;

  if (
    action.kind === "set_task_completion" &&
    (current.completed_at !== null) === action.completed
  )
    return serviceError(
      "This checklist item already has that completion state",
      409,
    );

  const fields =
    action.kind === "edit_task"
      ? { task: action.task, notes: action.notes, ...deadline(action) }
      : { completed_at: action.completed ? now : null };

  await trx
    .updateTable("event_checklist_items")
    .set({ ...fields, updated_at: nextUpdatedAt })
    .where("id", "=", action.id)
    .where("booking_id", "=", bookingId)
    .execute();
}

async function saveRequirement(
  trx: Transaction<DB>,
  bookingId: string,
  action: RequirementAction,
) {
  if (action.kind === "add_requirement") {
    await trx
      .insertInto("event_customer_requirements")
      .values({ booking_id: bookingId, ...requirementDetails(action) })
      .execute();

    return;
  }

  const current = await selectPreparationRequirements(trx, bookingId)
    .where("id", "=", action.id)
    .select(["updated_at", "received_at"])
    .executeTakeFirst();

  if (!current) return serviceError("Customer requirement not found", 404);

  if (current.updated_at.toISOString() !== action.expectedUpdatedAt)
    return stale;

  if (action.kind === "mark_received" && current.received_at !== null)
    return serviceError("This requirement is already received", 409);

  const fields =
    action.kind === "mark_received"
      ? {
          received_at: new Date(action.receivedAt),
          received_via: action.receivedVia,
          notes: action.notes,
        }
      : requirementDetails(action);

  await trx
    .updateTable("event_customer_requirements")
    .set({ ...fields, updated_at: nextUpdatedAt })
    .where("id", "=", action.id)
    .where("booking_id", "=", bookingId)
    .execute();
}

function requirementDetails(
  action: Extract<
    RequirementAction,
    { kind: "add_requirement" | "edit_requirement" }
  >,
) {
  return {
    requirement: action.requirement,
    description: action.description,
    notes: action.notes,
    ...deadline(action),
  };
}

type ActivityDetails = Extract<
  ActivityAction,
  { kind: "add_activity" | "edit_activity" }
>;

function scheduledActivity(
  action: ActivityDetails,
  day: string,
  timeZone: string,
) {
  const scheduledAt = new Date(action.scheduledAt);

  if (calendarDateInTimeZone(scheduledAt, timeZone) !== day)
    return serviceError(
      "Scheduled time must fall on the event day in the booking time zone",
      400,
    );

  return {
    activity: action.activity,
    description: action.description,
    scheduled_at: scheduledAt,
  };
}

async function lockScheduledDay(
  trx: Transaction<DB>,
  bookingId: string,
  eventDayId: string,
) {
  const day = await selectPreparationDays(trx, bookingId)
    .where("id", "=", eventDayId)
    .forUpdate()
    .executeTakeFirst();

  if (!day) return serviceError("Event day not found", 404);

  if (day.status !== "scheduled")
    return serviceError("This event day is no longer scheduled", 409);

  return day;
}

async function saveActivity(
  trx: Transaction<DB>,
  booking: Booking,
  action: ActivityAction,
) {
  const { bookingId, timeZone } = booking;

  if (action.kind === "add_activity") {
    const day = await lockScheduledDay(trx, bookingId, action.eventDayId);

    if ("message" in day) return day;

    const fields = scheduledActivity(action, day.day, timeZone);

    if ("message" in fields) return fields;

    await trx
      .insertInto("event_timeline_items")
      .values({ event_day_id: day.id, ...fields })
      .execute();

    return;
  }

  const current = await selectPreparationActivities(trx, bookingId)
    .where("item.id", "=", action.id)
    .select(["item.event_day_id", "item.updated_at", "item.status"])
    .executeTakeFirst();

  if (!current) return serviceError("Timeline activity not found", 404);

  if (current.updated_at.toISOString() !== action.expectedUpdatedAt)
    return stale;

  if (
    action.kind === "edit_activity" &&
    current.event_day_id !== action.eventDayId
  )
    return serviceError("An activity must stay on its original event day", 409);

  const day = await lockScheduledDay(trx, bookingId, current.event_day_id);

  if ("message" in day) return day;

  const update = trx
    .updateTable("event_timeline_items")
    .where("id", "=", action.id)
    .where("event_day_id", "=", day.id)
    .set({ updated_at: nextUpdatedAt });

  switch (action.kind) {
    case "edit_activity": {
      const fields = scheduledActivity(action, day.day, timeZone);

      if ("message" in fields) return fields;

      await update.set(fields).execute();

      return;
    }
    case "complete_activity":
      if (current.status !== "pending")
        return serviceError("Only pending activities can be completed", 409);

      await update.set({ status: "completed", finished_at: now }).execute();

      return;
    case "edit_finish_time":
    case "reopen_activity":
      if (current.status !== "completed")
        return serviceError("This activity has not been completed", 409);

      await update
        .set(
          action.kind === "reopen_activity"
            ? { status: "pending", finished_at: null }
            : { finished_at: new Date(action.finishedAt) },
        )
        .execute();
  }
}

export function saveEventPreparation(
  db: Kysely<DB>,
  target: PreparationTarget,
  action: PreparationAction,
) {
  return db.transaction().execute(async (trx) => {
    // Schedule and booking changes take the parent booking lock first too.
    const booking = await selectPreparationBooking(trx, target)
      .forUpdate("b")
      .executeTakeFirst();

    if (!booking) return bookingNotFound;

    let error;

    switch (action.kind) {
      case "add_task":
      case "edit_task":
      case "set_task_completion":
        error = await saveTask(trx, booking.bookingId, action);
        break;
      case "add_requirement":
      case "edit_requirement":
      case "mark_received":
        error = await saveRequirement(trx, booking.bookingId, action);
        break;
      default:
        error = await saveActivity(trx, booking, action);
    }

    return error ?? readPreparation(trx, booking);
  });
}
