import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { bookingRevision, nextBookingRevision } from "./booking-revision.js";

export async function updateRequestedDayTimesData(
  db: Transaction<DB>,
  bookingId: string,
  dayId: string,
  times: { startsAt: string; endsAt: string },
) {
  await db
    .updateTable("event_days")
    .set({
      starts_at: new Date(times.startsAt),
      ends_at: new Date(times.endsAt),
      updated_at: sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 microsecond')`,
    })
    .where("booking_request_id", "=", bookingId)
    .where("id", "=", dayId)
    .where("status", "=", "requested")
    .returning("id")
    .executeTakeFirstOrThrow();

  return db
    .updateTable("booking_requests")
    .set({ updated_at: nextBookingRevision })
    .where("id", "=", bookingId)
    .returningAll()
    .returning(bookingRevision.as("revision"))
    .executeTakeFirstOrThrow();
}
