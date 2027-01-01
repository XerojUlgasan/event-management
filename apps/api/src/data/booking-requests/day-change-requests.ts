import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { utcTimestampSql } from "../../utils/sql-page.js";

export const sourceDayRevision = utcTimestampSql("updated_at");

export function selectDayChangeRequests(db: Kysely<DB>) {
  return db
    .selectFrom("event_day_change_requests as r")
    .innerJoin("event_days as d", (join) =>
      join
        .onRef("d.id", "=", "r.event_day_id")
        .onRef("d.booking_request_id", "=", "r.booking_request_id"),
    )
    .innerJoin("booking_requests as b", "b.id", "r.booking_request_id")
    .select([
      "r.id",
      "r.booking_request_id as bookingId",
      "r.event_day_id as eventDayId",
      "b.contact_name as customerName",
      "b.event_type as eventType",
      "b.time_zone as timeZone",
      sql<string>`d.event_date::text`.as("date"),
      "d.starts_at as startsAt",
      "d.ends_at as endsAt",
      "r.kind",
      sql<
        string | null
      >`case when r.kind = 'reschedule' then r.payload->>'proposedDate' when r.kind = 'edit_day' and r.payload->'after'->>'date' <> d.event_date::text then r.payload->'after'->>'date' else null end`.as(
        "proposedDate",
      ),
      // A cancelled booking cannot reopen, so nobody can decide its requests.
      sql<DayChangeRequest["status"]>`case
        when r.status = 'pending' and (b.status in ('cancelled', 'declined') or exists (select 1 from inquiry_workflows w where w.booking_request_id = b.id and w.closed_at is not null)) then 'closed'
        else r.status::text
      end`.as("status"),
      "r.decline_reason as declineReason",
      "r.replacement_day_id as replacementDayId",
      "r.created_at as createdAt",
      "r.decided_at as decidedAt",
      utcTimestampSql("r.source_day_updated_at").as("sourceDayRevision"),
    ]);
}

type ChangeRow = Awaited<
  ReturnType<
    ReturnType<typeof selectDayChangeRequests>["executeTakeFirstOrThrow"]
  >
>;

export function dayChangeResponse(
  row: ChangeRow & { payload?: unknown },
): DayChangeRequest {
  const {
    sourceDayRevision: _sourceDayRevision,
    payload: _payload,
    startsAt,
    endsAt,
    createdAt,
    decidedAt,
    customerName,
    timeZone,
    ...request
  } = row;

  if (!timeZone)
    throw new Error("A scheduled day requires a booking time zone");

  return {
    ...request,
    customerName: customerName ?? "Customer",
    timeZone,
    startsAt: startsAt?.toISOString() ?? null,
    endsAt: endsAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    decidedAt: decidedAt?.toISOString() ?? null,
  };
}
