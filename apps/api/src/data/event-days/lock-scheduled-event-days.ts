import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

// Call after locking the parent booking; keep child locks in a stable order.
export function lockScheduledEventDaysData(
  db: Transaction<DB>,
  bookingId: string,
) {
  return db
    .selectFrom("event_days")
    .select("id")
    .where("booking_request_id", "=", bookingId)
    .where("status", "=", "scheduled")
    .orderBy("id")
    .forUpdate()
    .execute();
}
