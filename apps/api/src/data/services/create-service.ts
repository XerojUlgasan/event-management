import { randomUUID } from "node:crypto";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { columns } from "./service-columns.js";

export async function createServiceData(
  db: Transaction<DB>,
  data: ServiceContent,
  slug: string,
  organizerId?: string,
) {
  const { slug: listingSlug, thumbnail_media_id, gallery_media_ids, ...values } = columns(data, slug);
  const versionId = randomUUID();
  const row = await db
    .insertInto("services")
    .values({
      slug: listingSlug, thumbnail_media_id, gallery_media_ids,
      current_version_id: versionId,
      ...(organizerId ? { organizer_id: organizerId } : {}),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const version = await db
    .insertInto("service_versions")
    .values({
      ...values,
      id: versionId,
      organizer_id: row.organizer_id,
      service_id: row.id,
      version_no: 1,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  const { id: version_id, service_id: _serviceId, ...fields } = version;

  return { ...fields, ...row, version_id };
}
