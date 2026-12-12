import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

// A request keeps its own date and times. Only the first operational row
// links to it, even after the schedule has been moved more than once.
export async function listRequestedDaySchedulesData(
  db: Kysely<DB>,
  bookingIds: string[],
) {
  const rows = await db
    .selectFrom("event_days")
    .select([
      "id",
      "booking_request_id",
      "requested_event_day_id",
      "starts_at",
      "ends_at",
      "status",
      "replacement_event_day_id",
      sql<string>`day::text`.as("day"),
    ])
    .where("booking_request_id", "in", bookingIds)
    .orderBy("day")
    .execute();

  const byId = new Map(rows.map((row) => [row.id, row]));

  const scheduled = new Map(
    rows.flatMap((row) =>
      row.requested_event_day_id
        ? [[row.requested_event_day_id, row] as const]
        : [],
    ),
  );

  const requests = rows
    .filter((row) => row.status === "requested")
    .map((row) => {
      const first = scheduled.get(row.id);
      let current = first;
      const visited = new Set<string>();

      while (current?.replacement_event_day_id) {
        if (visited.has(current.id))
          throw new Error("Invalid event day replacement chain");

        visited.add(current.id);
        current = byId.get(current.replacement_event_day_id);

        if (!current || current.booking_request_id !== row.booking_request_id)
          throw new Error("Missing event day replacement");
      }

      return {
        id: row.id,
        bookingId: row.booking_request_id,
        date: row.day,
        startsAt: row.starts_at?.toISOString() ?? null,
        endsAt: row.ends_at?.toISOString() ?? null,
        eventDayId: first?.id,
        operationalSchedule:
          current?.starts_at && current.ends_at
            ? {
                id: current.id,
                day: current.day,
                startsAt: current.starts_at.toISOString(),
                endsAt: current.ends_at.toISOString(),
                status: current.status,
              }
            : null,
      };
    });

  const grouped = new Map<string, typeof requests>();

  for (const request of requests) {
    const group = grouped.get(request.bookingId) ?? [];
    group.push(request);
    grouped.set(request.bookingId, group);
  }

  return grouped;
}
