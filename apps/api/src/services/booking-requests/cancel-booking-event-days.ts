import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { endEventDayData } from "../../data/event-days/end-event-day.js";

// The caller holds the booking lock until its status and history are updated.
export async function cancelBookingEventDaysService(
  trx: Transaction<DB>,
  bookingId: string,
) {
  const days = await trx
    .selectFrom("event_days")
    .select(["id", "status"])
    .where("booking_request_id", "=", bookingId)
    .where("status", "in", ["requested", "scheduled", "postponed"])
    .orderBy("id")
    .forUpdate()
    .execute();

  const requestedIds = days
    .filter(({ status }) => status === "requested")
    .map(({ id }) => id);

  if (requestedIds.length)
    await trx
      .updateTable("event_days")
      .set({ decision_at: null, decision_by: null, decision_snapshot: null })
      .where("id", "in", requestedIds)
      .execute();

  for (const { id } of days) await endEventDayData(trx, id, "cancelled", null);
}
