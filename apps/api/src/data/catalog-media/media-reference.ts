import { sql, type RawBuilder } from "kysely";

const galleryContainsMedia = (
  gallery: RawBuilder<unknown>,
  id: RawBuilder<unknown>,
) => sql<boolean>`${gallery} @> ARRAY[${id}]::uuid[]`;

export const catalogOwnerContainsMedia = (
  alias: string,
  id: RawBuilder<unknown>,
) =>
  sql<boolean>`(${sql.ref(`${alias}.thumbnail_media_id`)} = ${id}::uuid OR ${galleryContainsMedia(sql.ref(`${alias}.gallery_media_ids`), id)})`;

export const anyCatalogOwnerContainsMedia = (
  id: RawBuilder<unknown>,
) => sql<boolean>`(
  EXISTS (SELECT 1 FROM packages p WHERE p.deleted_at IS NULL AND ${catalogOwnerContainsMedia("p", id)})
  OR EXISTS (SELECT 1 FROM services s WHERE s.deleted_at IS NULL AND ${catalogOwnerContainsMedia("s", id)})
)`;
