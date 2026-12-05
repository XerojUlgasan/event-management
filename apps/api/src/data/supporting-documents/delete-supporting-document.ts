import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export function getSupportingDocumentStorageKeyData(
  db: Kysely<DB>,
  id: string,
  organizerId?: string,
) {
  return db
    .selectFrom("supporting_documents")
    .select(["storage_key", "organizer_id"])
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    )
    .executeTakeFirst();
}

export function deleteSupportingDocumentData(
  db: Kysely<DB>,
  id: string,
  organizerId: string,
) {
  return db
    .deleteFrom("supporting_documents")
    .where("id", "=", id)
    .where("organizer_id", "=", organizerId)
    .execute();
}
