import type { Kysely } from "kysely";
import { listFailedDocumentChunksData } from "../../data/supporting-documents/list-failed-document-chunks.js";
import { listSupportingDocumentsData } from "../../data/supporting-documents/list-supporting-documents.js";
import { lockSupportingDocumentData } from "../../data/supporting-documents/lock-supporting-document.js";
import type { DB } from "../../db/types.js";
import { ensureBackgroundJobScheduledService } from "../background-jobs/enqueue-job.js";
import { toSupportingDocument } from "./supporting-document-dto.js";

export async function retrySupportingDocumentService(
  db: Kysely<DB>,
  documentId: string,
  organizerId?: string,
) {
  return db.transaction().execute(async (trx) => {
    const row = await lockSupportingDocumentData(trx, documentId, {
      organizerId,
    });

    if (!row) return { status: 404 as const, message: "Document not found." };

    const scope = { documentId, organizerId: row.organizer_id };
    const [document] = await listSupportingDocumentsData(trx, scope);

    if (!document || !toSupportingDocument(document).canRetry)
      return {
        status: 409 as const,
        message: "There is no failed work to retry.",
      };

    if (row.extraction_status === "pending") {
      await ensureBackgroundJobScheduledService(
        trx,
        "extract_supporting_document",
        { documentId },
        row.organizer_id,
      );
    } else {
      const rows = await listFailedDocumentChunksData(
        trx,
        documentId,
        row.organizer_id,
      );

      for (const { id } of rows)
        await ensureBackgroundJobScheduledService(
          trx,
          "embed_document_chunk",
          { chunkId: id },
          row.organizer_id,
        );
    }

    const [updated] = await listSupportingDocumentsData(trx, scope);

    if (!updated) throw new Error("Retried supporting document was not found");

    return toSupportingDocument(updated);
  });
}
