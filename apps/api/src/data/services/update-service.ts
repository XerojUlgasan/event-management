import type { CatalogItem } from "../catalog/catalog-version.js";
import { sql, type Transaction } from "kysely";
import type { DB, JsonValue } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { columns } from "./service-columns.js";

export async function updateServiceData(
  db: Transaction<DB>,
  current: CatalogItem<"services">,
  data: ServiceContent,
  slug: string,
  now: Date,
) {
  const {
    slug: listingSlug,
    thumbnail_media_id,
    gallery_media_ids,
    ...values
  } = columns(data, slug);
  const { id: _previousId, ...previous } = await db
    .selectFrom("service_versions")
    .selectAll()
    .where("id", "=", current.current_version_id)
    .executeTakeFirstOrThrow();
  const version = await db
    .insertInto("service_versions")
    .values({
      ...previous,
      contents: sql<JsonValue>`${JSON.stringify(previous.contents)}::jsonb`,
      addons: sql<JsonValue>`${JSON.stringify(previous.addons)}::jsonb`,
      ...values,
      version_no: previous.version_no + 1,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const row = await db
    .updateTable("services")
    .set({
      slug: listingSlug,
      thumbnail_media_id,
      gallery_media_ids,
      current_version_id: version.id,
      updated_at: now,
    })
    .where("id", "=", current.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  const { id: version_id, service_id: _serviceId, ...fields } = version;

  return { ...fields, ...row, version_id };
}
