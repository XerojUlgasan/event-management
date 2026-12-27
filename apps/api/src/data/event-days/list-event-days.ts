import { sql } from "kysely";
import type { Database, DayRow } from "./types.js";

export async function listEventDaysData(
  db: Database,
  bookingId?: string,
  dayId?: string,
) {
  return (
    await sql<DayRow>`
      select d.id, d.booking_request_id, b.event_type,
        case when brief.rule_snapshot -> 'selections' ? 'packageName'
          then brief.rule_snapshot #>> '{selections,packageName}'
          else p.name
        end as package_name,
        b.time_zone, d.event_date::text as day, d.starts_at, d.ends_at,
        d.status, d.replacement_event_day_id, b.status as booking_status
      from event_days d
      join booking_requests b on b.id=d.booking_request_id and b.submitted_at is not null
      left join event_days_package dp on dp.event_day_id=d.id
      left join packages p on p.id=dp.package_id
      left join lateral (
      select * from inquiry_event_briefs history where history.event_day_id=d.id
      order by history.confirmed_at desc, history.id desc limit 1
    ) brief on true
      where d.status not in ('requested', 'declined')
        and (${dayId ?? null}::uuid is null or d.id=${dayId ?? null}::uuid)
        and (${bookingId ?? null}::uuid is null or d.booking_request_id=${bookingId ?? null}::uuid)
      order by d.starts_at, d.id
    `.execute(db)
  ).rows;
}
