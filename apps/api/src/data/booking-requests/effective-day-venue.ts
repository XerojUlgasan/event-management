import { sql } from "kysely";

// These queries share the outer event-day alias d. Each join returns at most one row per day.
export const effectiveVenueJoins = sql`
  left join event_days_venue dv on dv.event_day_id = d.id
  left join event_days_package dp on dp.event_day_id = d.id
  left join package_versions p on p.id = dp.package_version_id
`;

export const effectiveVenueId = sql`coalesce(dv.venue_id, p.venue_id)`;

export const effectiveVenueVersionId = sql`coalesce(dv.venue_version_id, p.venue_version_id)`;
