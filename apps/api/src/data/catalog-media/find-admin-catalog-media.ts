import { sql } from "kysely";
import {
  anyCatalogOwnerContainsMedia,
  catalogOwnerContainsMedia,
} from "./media-reference.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findAdminCatalogMediaData = (
  db: Database,
  id: string,
  actorId: string,
) =>
  db
    .selectFrom("media_assets as m")
    .selectAll("m")
    .where("m.id", "=", id)
    .where("m.source", "=", "upload")
    .where(canAdminAccessOrganizer(sql.ref("m.organizer_id"), actorId))
    .where((eb) =>
      eb.or([
        eb("m.created_by", "=", actorId),
        anyCatalogOwnerContainsMedia(sql.ref("m.id")),
        eb.exists(
          eb
            .selectFrom("venues as v")
            .select("v.id")
    .where("v.deleted_at", "is", null)
            .whereRef("v.organizer_id", "=", "m.organizer_id")
            .where(catalogOwnerContainsMedia("v", sql.ref("m.id"))),
        ),
      ]),
    )
    .executeTakeFirst();
