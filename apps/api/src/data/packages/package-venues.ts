import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";

export async function packageVenueIds(db: Transaction<DB>, versionId: string) {
  const rows = await sql<{ venue_id: string }>`select venue_id from package_version_venues where package_version_id = ${versionId} order by sort_order`.execute(db);
  return rows.rows.map((row) => row.venue_id);
}

export function requestedVenueIds(content: Content, previous: string[] = []) {
  return content.venueIds !== undefined ? content.venueIds : content.venueId !== undefined ? (content.venueId ? [content.venueId] : []) : previous;
}

export async function insertPackageVenues(db: Transaction<DB>, organizerId: string, versionId: string, ids: string[], previousVersionId?: string, preservePins = false) {
  for (const [index, id] of ids.entries()) {
    if (preservePins && previousVersionId) {
      await sql`insert into package_version_venues (organizer_id, package_version_id, venue_id, venue_version_id, sort_order)
        select organizer_id, ${versionId}, venue_id, venue_version_id, ${index} from package_version_venues
        where organizer_id = ${organizerId} and package_version_id = ${previousVersionId} and venue_id = ${id}`.execute(db);
    } else {
      await sql`insert into package_version_venues (organizer_id, package_version_id, venue_id, venue_version_id, sort_order)
        select organizer_id, ${versionId}, id, current_version_id, ${index} from venues where organizer_id = ${organizerId} and id = ${id}`.execute(db);
    }
  }
}
