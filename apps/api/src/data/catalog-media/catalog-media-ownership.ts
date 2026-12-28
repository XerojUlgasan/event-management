import { sql } from "kysely";
import type { Database, ListingOwner } from "../catalog/catalog-types.js";
import { findVenueMediaOwnersData } from "../venues/venue-queries.js";
import { catalogOwnerContainsMedia } from "./media-reference.js";

export async function findMediaOwnersData(db: Database, id: string) {
  const packages = await db
    .selectFrom("packages as p")
    .select(["p.id", "p.package_type", "p.custom_for_booking_request_id"])
    .where("p.deleted_at", "is", null)
    .where("p.deleted_at", "is", null)
    .where(catalogOwnerContainsMedia("p", sql`${id}`))
    .execute();

  const services = await db
    .selectFrom("services as s")
    .select("s.id")
    .where("s.deleted_at", "is", null)
    .where(catalogOwnerContainsMedia("s", sql`${id}`))
    .execute();

  const venues = await findVenueMediaOwnersData(db, id);

  return { packages, services, venues };
}

export async function listOwnerMediaIdsData(
  db: Database,
  owner: ListingOwner | { kind: "venue"; id: string },
) {
  const table = `${owner.kind}s`;
  const result = await sql<{ id: string }>`
    SELECT m.id FROM media_assets m
    JOIN ${sql.table(table)} o ON o.id = ${owner.id}::uuid
    WHERE m.source = 'upload' AND (
      ${catalogOwnerContainsMedia("o", sql.ref("m.id"))}
    ) ORDER BY m.id
  `.execute(db);

  return result.rows.map((row) => row.id);
}

export async function updateMediaStorageKeyData(
  db: Database,
  id: string,
  key: string,
) {
  await db
    .updateTable("media_assets")
    .set({ storage_key: key })
    .where("id", "=", id)
    .execute();
}
