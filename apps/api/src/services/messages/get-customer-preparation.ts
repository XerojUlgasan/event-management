import { customerEventPreparationSchema } from "@event-management/contracts/event-preparation";
import { sql, type Kysely } from "kysely";
import {
  eventPreparationEligible,
  selectPreparationActivities,
  selectPreparationRequirements,
  selectPreparationTasks,
} from "../../data/booking-requests/event-preparation.js";
import type { DB } from "../../db/types.js";

export async function getCustomerPreparation(
  db: Kysely<DB>,
  customerId: string,
  id: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const conversation = await trx
        .selectFrom("conversations")
        .select(["booking_request_id", "organizer_id"])
        .where("id", "=", id)
        .where("customer_id", "=", customerId)
        .executeTakeFirst();

      if (!conversation) return { found: false } as const;

      if (!conversation.booking_request_id || !conversation.organizer_id)
        return { found: true, preparation: null } as const;

      const booking = await trx
        .selectFrom("booking_requests as b")
        .select(["b.id", "b.time_zone"])
        .where("b.id", "=", conversation.booking_request_id)
        .where("b.organizer_id", "=", conversation.organizer_id)
        .where("b.customer_id", "=", customerId)
        .where("b.submitted_at", "is not", null)
        .where(eventPreparationEligible)
        .executeTakeFirst();

      if (!booking?.time_zone)
        return { found: true, preparation: null } as const;

      const tasks = await selectPreparationTasks(trx, booking.id)
        .where("is_customer_visible", "=", true)
        .select([
          "task",
          "is_required as isRequired",
          "due_at as dueAt",
          "completed_at as completedAt",
        ])
        .orderBy("due_at", (o) => o.asc().nullsLast())
        .orderBy("id")
        .execute();

      const requirements = await selectPreparationRequirements(trx, booking.id)
        .where("is_customer_visible", "=", true)
        .select([
          "requirement",
          "description",
          "is_required as isRequired",
          "due_at as dueAt",
          "received_at as receivedAt",
        ])
        .orderBy("due_at", (o) => o.asc().nullsLast())
        .orderBy("id")
        .execute();

      const activities = await selectPreparationActivities(trx, booking.id)
        .where("day.status", "=", "scheduled")
        .where("item.is_customer_visible", "=", true)
        .select([
          "day.id as eventDayId",
          sql<string>`day.event_date::text`.as("eventDay"),
          "item.scheduled_at as scheduledAt",
          "item.activity",
          "item.description",
        ])
        .orderBy("day.event_date")
        .orderBy("item.scheduled_at")
        .orderBy("item.id")
        .execute();

      return {
        found: true,
        preparation: customerEventPreparationSchema.parse({
          timeZone: booking.time_zone,
          tasks: tasks.map(({ dueAt, completedAt, ...item }) => ({
            ...item,
            dueAt: dueAt?.toISOString() ?? null,
            completed: completedAt !== null,
          })),
          requirements: requirements.map(({ dueAt, receivedAt, ...item }) => ({
            ...item,
            dueAt: dueAt?.toISOString() ?? null,
            received: receivedAt !== null,
          })),
          activities: activities.map(({ scheduledAt, ...item }) => ({
            ...item,
            scheduledAt: scheduledAt.toISOString(),
          })),
        }),
      } as const;
    });
}
