import { sentCatalogPhotoReference } from "./find-sent-catalog-photo.js";
import { sql, type ExpressionBuilder } from "kysely";
import {
  anyCatalogOwnerContainsMedia,
  catalogOwnerContainsMedia,
} from "./media-reference.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const catalogMediaHasReference = (
  eb: ExpressionBuilder<DB & { m: DB["media_assets"] }, "m">,
) =>
  eb.or([
    eb.exists(
      eb
        .selectFrom("messages as message")
        .innerJoin(
          "conversations as thread",
          "thread.id",
          "message.conversation_id",
        )
        .select("message.id")
        .where("message.shared_catalog", "is not", null)
        .whereRef("thread.organizer_id", "=", "m.organizer_id")
        .where(sentCatalogPhotoReference(sql.ref("m.id"))),
    ),
    anyCatalogOwnerContainsMedia(sql.ref("m.id")),
    eb.exists(
      eb
        .selectFrom("venues as v")
        .select("v.id")
    .where("v.deleted_at", "is", null)
        .whereRef("v.organizer_id", "=", "m.organizer_id")
        .where(catalogOwnerContainsMedia("v", sql.ref("m.id"))),
    ),
    eb("m.showcase_record_id", "is not", null),
    eb.exists(
      eb
        .selectFrom("showcase_records")
        .select("id")
        .whereRef("cover_media_id", "=", "m.id"),
    ),
  ]);

export const hasCatalogMediaReferenceData = (db: Database, id: string) =>
  db
    .selectFrom("media_assets as m")
    .select("m.id")
    .where("m.id", "=", id)
    .where(catalogMediaHasReference)
    .executeTakeFirst();
