import { currentCatalog } from "../catalog/catalog-version.js";
import { sql, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { Database } from "../catalog/catalog-types.js";
import { catalogOwnerContainsMedia } from "../catalog-media/media-reference.js";

export const activeVenues = (db: Database, organizerId: string) =>
  db
    .selectFrom(currentCatalog("venues", "venues"))
    .where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null);

export const listAdminVenuesData = (db: Database, organizerId: string) =>
  activeVenues(db, organizerId)
    .select([
      "id",
      "slug",
      "name",
      "description",
      "location",
      "max_guests",
      "fixed_price_pesos",
      "thumbnail_media_id",
      "published_at",
      "archived_at",
    ])
    .orderBy("name")
    .orderBy("id")
    .execute();

export const findAdminVenueData = (
  db: Database,
  organizerId: string,
  id: string,
) =>
  activeVenues(db, organizerId)
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export async function lockVenueData(
  db: Transaction<DB>,
  organizerId: string,
  id: string,
) {
  const locked = await db.selectFrom("venues").select("id")
    .where("id", "=", id).where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null).where("deleted_at", "is", null)
    .forUpdate().executeTakeFirst();

  return locked ? findAdminVenueData(db, organizerId, id) : undefined;
}

export const findVenueMediaOwnersData = (db: Database, mediaId: string) =>
  db
    .selectFrom(currentCatalog("venues", "v"))
    .select("v.id")
    .where("v.deleted_at", "is", null)
    .where(catalogOwnerContainsMedia("v", sql`${mediaId}`))
    .execute();
