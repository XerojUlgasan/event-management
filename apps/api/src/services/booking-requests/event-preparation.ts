import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  eventPreparationSchema,
  type EventPreparation,
  type PreparationAction,
  type StaffTimelineCompletion,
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

type CompletionAction = Extract<PreparationAction, { kind: "set_completion" }>;

type VisibilityAction = Extract<PreparationAction, { kind: "set_visibility" }>;

type TaskAction =
  | Extract<PreparationAction, { kind: "add_task" | "edit_task" }>
  | CompletionAction
  | VisibilityAction;

type RequirementAction =
  | Extract<PreparationAction, { kind: "add_requirement" | "edit_requirement" }>
  | CompletionAction
  | VisibilityAction;

type ActivityAction =
  | Extract<PreparationAction, { kind: "add_activity" | "edit_activity" }>
  | CompletionAction
  | VisibilityAction;

function completionAction(action: PreparationAction) {
  // Older clients send separate commands for each preparation list.
  switch (action.kind) {
    case "set_task_completion":
      return { ...action, kind: "set_completion", target: "task" } as const;
    case "mark_received":
      return {
        ...action,
        kind: "set_completion",
        target: "requirement",
        completed: true,
      } as const;
    case "complete_activity":
    case "reopen_activity":
      return {
        ...action,
        kind: "set_completion",
        target: "activity",
        completed: action.kind === "complete_activity",
      } as const;
    default:
      return action;
  }
}

function changeCompletion(
  completed: boolean,
  wasCompleted: boolean,
  conflictMessage: string,
) {
  if (completed === wasCompleted) return serviceError(conflictMessage, 409);

  return { timestamp: completed ? now : null };
}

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
        is_customer_visible: action.isCustomerVisible,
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

  const update = trx
    .updateTable("event_checklist_items")
    .set({ updated_at: nextUpdatedAt })
    .where("id", "=", action.id)
    .where("booking_id", "=", bookingId);

  if (action.kind === "edit_task") {
    await update
      .set({
        task: action.task,
        notes: action.notes,
        is_customer_visible: action.isCustomerVisible,
        ...deadline(action),
      })
      .execute();

    return;
  }

  if (action.kind === "set_visibility") {
    await update
      .set({ is_customer_visible: action.isCustomerVisible })
      .execute();

    return;
  }

  const completion = changeCompletion(
    action.completed,
    current.completed_at !== null,
    "This checklist item already has that completion state",
  );

  if ("message" in completion) return completion;

  await update.set({ completed_at: completion.timestamp }).execute();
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

  const update = trx
    .updateTable("event_customer_requirements")
    .set({ updated_at: nextUpdatedAt })
    .where("id", "=", action.id)
    .where("booking_id", "=", bookingId);

  if (action.kind === "edit_requirement") {
    await update.set(requirementDetails(action)).execute();

    return;
  }

  if (action.kind === "set_visibility") {
    await update
      .set({ is_customer_visible: action.isCustomerVisible })
      .execute();

    return;
  }

  const completion = changeCompletion(
    action.completed,
    current.received_at !== null,
    action.completed
      ? "This requirement is already received"
      : "This requirement has not been received",
  );

  if ("message" in completion) return completion;

  await update.set({ received_at: completion.timestamp }).execute();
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
    is_customer_visible: action.isCustomerVisible,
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
    is_customer_visible: action.isCustomerVisible,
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

  if (action.kind === "edit_activity") {
    const fields = scheduledActivity(action, day.day, timeZone);

    if ("message" in fields) return fields;

    await update.set(fields).execute();

    return;
  }

  if (action.kind === "set_visibility") {
    await update
      .set({ is_customer_visible: action.isCustomerVisible })
      .execute();

    return;
  }

  return completeTimelineActivity(trx, day.id, current, action);
}

export async function completeTimelineActivity(
  trx: Transaction<DB>,
  eventDayId: string,
  current: { status: "pending" | "completed"; updated_at: Date },
  action: StaffTimelineCompletion,
) {
  if (current.updated_at.toISOString() !== action.expectedUpdatedAt)
    return stale;

  const completion = changeCompletion(
    action.completed,
    current.status === "completed",
    action.completed
      ? "Only pending activities can be completed"
      : "This activity has not been completed",
  );

  if ("message" in completion) return completion;

  await trx
    .updateTable("event_timeline_items")
    .where("id", "=", action.id)
    .where("event_day_id", "=", eventDayId)
    .set({
      updated_at: nextUpdatedAt,
      status: action.completed ? "completed" : "pending",
      finished_at: completion.timestamp,
    })
    .execute();
}

export function saveEventPreparation(
  db: Kysely<DB>,
  target: PreparationTarget,
  input: PreparationAction,
) {
  const action = completionAction(input);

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
        error = await saveTask(trx, booking.bookingId, action);
        break;
      case "add_requirement":
      case "edit_requirement":
        error = await saveRequirement(trx, booking.bookingId, action);
        break;
      case "add_activity":
      case "edit_activity":
        error = await saveActivity(trx, booking, action);
        break;
      case "set_completion":
      case "set_visibility":
        switch (action.target) {
          case "task":
            error = await saveTask(trx, booking.bookingId, action);
            break;
          case "requirement":
            error = await saveRequirement(trx, booking.bookingId, action);
            break;
          case "activity":
            error = await saveActivity(trx, booking, action);
        }
    }

    return error ?? readPreparation(trx, booking);
  });
}
