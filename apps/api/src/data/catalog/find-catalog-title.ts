import { currentCatalog } from "./catalog-version.js";
import { sql, type Kysely, type SqlBool, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export function findCatalogTitleData(
  db: Kysely<DB> | Transaction<DB>,
  table: "packages" | "services",
  title: { name: string; slug: string },
  exceptId?: string,
  organizerId?: string,
) {
  let query = db
    .selectFrom(currentCatalog(table, "listing"))
    .select("id")
    .where(
      sql<SqlBool>`(lower(name) = ${title.name.toLowerCase()} or slug = ${title.slug})`,
    );

  if (table === "packages")
    query = query.where(sql<SqlBool>`package_type = 'catalog'`);

  if (exceptId) query = query.where("id", "!=", exceptId);

  if (organizerId) query = query.where("organizer_id", "=", organizerId);

  return query.executeTakeFirst();
}
