import { sql } from "kysely";

// These queries share the outer event-day alias d. Each join returns at most one row per day.
export const effectiveVenueJoins = sql`
  left join event_days_venue dv on dv.event_day_id = d.id
`;

export const effectiveVenueId = sql`dv.venue_id`;

export const effectiveVenueVersionId = sql`dv.venue_version_id`;
