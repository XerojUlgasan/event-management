import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export function lockSupportingDocumentData(
  trx: Transaction<DB>,
  id: string,
  {
    extractionStatus,
    organizerId,
  }: { extractionStatus?: "pending"; organizerId?: string } = {},
) {
  const query = trx
    .selectFrom("supporting_documents")
    .select(["extraction_status", "organizer_id"])
    .where("id", "=", id)
    .$if(organizerId !== undefined, (query) =>
      query.where("organizer_id", "=", organizerId!),
    );

  return (
    extractionStatus
      ? query.where("extraction_status", "=", extractionStatus)
      : query
  )
    .forUpdate()
    .executeTakeFirst();
}
