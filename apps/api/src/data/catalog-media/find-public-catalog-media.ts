import { sql } from "kysely";
import { catalogOwnerContainsMedia } from "./media-reference.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findPublicCatalogMediaData = (db: Database, id: string) =>
  db
    .selectFrom("media_assets as m")
    .selectAll("m")
    .where("m.id", "=", id)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers as public_organizer")
          .select("public_organizer.id")
          .whereRef("public_organizer.id", "=", "m.organizer_id")
          .where("public_organizer.published_at", "is not", null),
      ),
    )
    .where("m.source", "=", "upload")
    .where(
      sql<boolean>`(
  EXISTS (SELECT 1 FROM packages p JOIN package_versions pv ON pv.id = p.current_version_id WHERE p.organizer_id = m.organizer_id
    AND p.package_type='catalog' AND pvv.published_at IS NOT NULL AND p.archived_at IS NULL AND p.deleted_at IS NULL
    AND ${catalogOwnerContainsMedia("p", sql.ref("m.id"))})
  OR EXISTS (SELECT 1 FROM services sv WHERE sv.organizer_id = m.organizer_id
    AND sv.archived_at IS NULL AND v.deleted_at IS NULL AND sv.deleted_at IS NULL
    AND ${catalogOwnerContainsMedia("sv", sql.ref("m.id"))})
  OR EXISTS (SELECT 1 FROM venues v JOIN venue_versions vv ON vv.id = v.current_version_id WHERE v.organizer_id = m.organizer_id
    AND vv.published_at IS NOT NULL AND v.archived_at IS NULL AND v.deleted_at IS NULL
    AND ${catalogOwnerContainsMedia("v", sql.ref("m.id"))})
)`,
    )
    .executeTakeFirst();
