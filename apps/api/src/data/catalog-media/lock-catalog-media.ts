import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export const lockCatalogMediaData = (db: Transaction<DB>, id: string) =>
  db
    .selectFrom("media_assets")
    .selectAll()
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();

export async function lockCatalogMediaSetData(
  db: Transaction<DB>,
  ids: string[],
  organizerId?: string,
) {
  const assets = ids.length
    ? await db
        .selectFrom("media_assets")
        .selectAll()
        .where("id", "in", ids)
        .$if(organizerId !== undefined, (query) =>
          query.where("organizer_id", "=", organizerId!),
        )
        .orderBy("id")
        .forUpdate()
        .execute()
    : [];

  return new Map(assets.map((asset) => [asset.id, asset]));
}
