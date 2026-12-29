import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { eventPreparationEligible } from "../../data/booking-requests/event-preparation.js";

export async function listOrganizerScheduleService(
  db: Kysely<DB>,
  organizerId: string,
  start: string,
  period: "week" | "month" = "month",
) {
  const length =
    period === "week" ? sql`interval '7 days'` : sql`interval '1 month'`;
  const rows = await db
    .selectFrom("event_days as e")
    .innerJoin("booking_requests as b", "b.id", "e.booking_request_id")
    .where("b.organizer_id", "=", organizerId)
    .where("b.submitted_at", "is not", null)
    .where("e.status", "=", "scheduled")
    .where("e.event_date", ">=", sql<Date>`${start}::date`)
    .where("e.event_date", "<", sql<Date>`${start}::date + ${length}`)
    .select([
      "e.id",
      "b.id as inquiryId",
      sql<string>`e.event_date::text`.as("day"),
      "e.starts_at as startsAt",
      "e.ends_at as endsAt",
      "b.time_zone as timeZone",
      "b.event_type as eventType",
      "b.contact_name as contactName",
      "e.status",
      eventPreparationEligible.as("canPrepare"),
    ])
    .$narrowType<{ startsAt: Date; endsAt: Date }>()
    .orderBy("e.event_date", "asc")
    .orderBy("e.starts_at", "asc")
    .orderBy("e.id", "asc")
    .execute();

  return rows.map((row) => ({
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  }));
}
