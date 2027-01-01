import { sql, type Transaction } from "kysely";
import { publishedVenueLocation } from "../venues/published-venue-location.js";
import type { VenueLocation } from "@event-management/contracts/organizer-catalog";
import type { DB } from "../../db/types.js";
import type { Database } from "../catalog/catalog-types.js";
import type { Content } from "../../controllers/packages/schemas.js";

export async function packageVenueIds(db: Database, versionId: string) {
  const rows = await sql<{
    venue_id: string;
  }>`select venue_id from package_version_venues where package_version_id = ${versionId} order by sort_order`.execute(
    db,
  );

  return rows.rows.map((row) => row.venue_id);
}

export function requestedVenueIds(content: Content, previous: string[] = []) {
  return content.venueIds !== undefined
    ? content.venueIds
    : content.venueId !== undefined
      ? content.venueId
        ? [content.venueId]
        : []
      : previous;
}

export async function insertPackageVenues(
  db: Transaction<DB>,
  organizerId: string,
  versionId: string,
  ids: string[],
  previousVersionId?: string,
  preservePins = false,
) {
  for (const [index, id] of ids.entries()) {
    if (preservePins && previousVersionId) {
      await sql`insert into package_version_venues (organizer_id, package_version_id, venue_id, venue_version_id, sort_order)
        select organizer_id, ${versionId}, venue_id, venue_version_id, ${index} from package_version_venues
        where organizer_id = ${organizerId} and package_version_id = ${previousVersionId} and venue_id = ${id}`.execute(
        db,
      );
    } else {
      await sql`insert into package_version_venues (organizer_id, package_version_id, venue_id, venue_version_id, sort_order)
        select organizer_id, ${versionId}, id, current_version_id, ${index} from venues where organizer_id = ${organizerId} and id = ${id}`.execute(
        db,
      );
    }
  }
}

/** Ordered, active venue options pinned to each package version. */
export async function loadPackageVenues(
  db: Database,
  versionIds: readonly string[],
) {
  if (!versionIds.length) return [];

  const result = await sql<{
    package_version_id: string;
    id: string;
    name: string;
    slug: string;
    location: string | null;
    thumbnail_media_id: string | null;
    fixed_price_pesos: number | null;
    max_guests: number;
    directions: VenueLocation | null;
  }>`
    select pvv.package_version_id, v.id, vv.name, v.slug, vv.location, v.thumbnail_media_id, vv.fixed_price_pesos, vv.max_guests, ${publishedVenueLocation(sql.ref("v.organizer_id"), sql.ref("v.id"))} as directions
    from package_version_venues pvv
    join venues v on v.id = pvv.venue_id and v.organizer_id = pvv.organizer_id
    join venue_versions vv on vv.id = pvv.venue_version_id and vv.organizer_id = pvv.organizer_id and vv.venue_id = v.id
    where pvv.package_version_id in (${sql.join(versionIds)}) and v.archived_at is null
    order by pvv.package_version_id, pvv.sort_order`.execute(db);

  return result.rows;
}
