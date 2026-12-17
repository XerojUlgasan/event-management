import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export async function listRequestedDaySchedulesData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const rows = await db
    .selectFrom("event_days")
    .select([
      "id",
      "booking_request_id",
      "starts_at",
      "ends_at",
      sql<string>`event_date::text`.as("day"),
    ])
    .where("booking_request_id", "in", bookingIds)
    .where("status", "=", "requested")
    .orderBy("event_date")
    .orderBy("created_at")
    .orderBy("id")
    .execute();

  type RequestedDay = {
    id: string;
    date: string;
    startsAt: string | null;
    endsAt: string | null;
  };
  const grouped = new Map<string, RequestedDay[]>();

  for (const row of rows) {
    const group = grouped.get(row.booking_request_id) ?? [];
    group.push({
      id: row.id,
      date: row.day,
      startsAt: row.starts_at?.toISOString() ?? null,
      endsAt: row.ends_at?.toISOString() ?? null,
    });
    grouped.set(row.booking_request_id, group);
  }

  return grouped;
}
