import { sql } from "kysely";

// These queries share the outer event-day alias d. Each join returns at most one row per day.
export const effectiveVenueJoins = sql`
  left join event_days_venue dv on dv.event_day_id = d.id
  left join event_days_package dp on dp.event_day_id = d.id
  left join packages p on p.id = dp.package_id
  left join lateral (
    select history.rule_snapshot from inquiry_event_briefs history
    where history.event_day_id = d.id and history.booking_request_id = d.booking_request_id
    order by history.confirmed_at desc, history.id desc limit 1
  ) brief on true
`;

export const effectiveVenueId = sql`case
  when brief.rule_snapshot -> 'selections' ? 'venueId' then coalesce(
    brief.rule_snapshot #>> '{selections,venueId}',
    brief.rule_snapshot #>> '{selections,packageVenueId}'
  )::uuid
  else coalesce(dv.venue_id, p.venue_id)
end`;
