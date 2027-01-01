import { sql, type Expression } from "kysely";
import type { VenueLocation } from "@event-management/contracts/organizer-catalog";
import { venuePinCoordinates } from "./venue-point.js";

// Only directions follow later publications. Never join the current version
// for prices, rules or inclusions, and never take coordinates from a draft.
export function publishedVenueLocation(
  organizerId: Expression<unknown>,
  venueId: Expression<unknown>,
) {
  return sql<VenueLocation | null>`(
    select json_build_object(
      'address', directions.location,
      'pin', ${venuePinCoordinates("directions.location_point")}
    )
    from venue_versions directions
    where directions.organizer_id = ${organizerId}
      and directions.venue_id = ${venueId}
      and directions.published_at is not null
      and directions.location ~ '[^[:space:]]'
    order by directions.version_no desc
    limit 1
  )`;
}
