import { validateShowcaseLinks } from "../venues/organizer-catalog.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { UpdateShowcaseRecord } from "@event-management/contracts/showcase";
import { lockShowcaseRecordData } from "../../data/showcase-records/lock-showcase-record.js";
import { updateShowcaseRecordData } from "../../data/showcase-records/update-showcase-record.js";
import { replaceShowcaseGalleryData } from "../../data/showcase-records/replace-showcase-gallery.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { showcaseDto } from "./showcase-dto.js";
import { lockAndValidateShowcaseMedia } from "./validate-showcase-media.js";
import { duplicateTitle } from "../../utils/catalog-title.js";

function notFound() {
  return { status: 404 as const, message: "Showcase not found." };
}

function stale() {
  return {
    status: 409 as const,
    message: "Showcase changed. Refresh and try again.",
  };
}

export async function updateShowcaseRecordService(
  db: Kysely<DB>,
  id: string,
  content: UpdateShowcaseRecord,
  organizerId?: string,
) {
  try {
    let removedMediaIds: string[] = [];

    const outcome = await db.transaction().execute(async (trx) => {
      const current = await lockShowcaseRecordData(trx, id, organizerId);

      if (!current) return notFound();

      if (current.updated_at.toISOString() !== content.expectedUpdatedAt)
        return stale();

      const invalid = await lockAndValidateShowcaseMedia(
        trx,
        content,
        id,
        organizerId,
      );

      if (invalid) return invalid;

      const invalidLinks = await validateShowcaseLinks(
        trx,
        organizerId,
        content.listingLinks,
      );

      if (invalidLinks) return invalidLinks;

      const now = new Date();
      await updateShowcaseRecordData(trx, id, {
        title: content.title.trim(),
        description: content.description.trim(),
        cover_media_id: content.coverMediaId,
        listing_links:
          content.listingLinks && JSON.stringify(content.listingLinks),
        updated_at: now,
      });

      removedMediaIds = await replaceShowcaseGalleryData(
        trx,
        id,
        content.mediaIds,
      );

      if (current.cover_media_id !== content.coverMediaId)
        removedMediaIds.push(current.cover_media_id);

      return showcaseDto(trx, { id, organizerId });
    });

    // Clean up orphaned media after the transaction commits.
    // Don't fail the update if cleanup fails — orphaned media will be retried.
    if (outcome && !("status" in outcome) && removedMediaIds.length) {
      try {
        await cleanupCatalogMediaService(db, removedMediaIds);
      } catch (cleanupError) {
        console.warn(
          "[update-showcase] media cleanup failed, will retry later:",
          cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError),
        );
      }
    }

    return outcome;
  } catch (cause) {
    const duplicate = duplicateTitle(
      cause,
      "A showcase with this title already exists.",
    );

    if (duplicate) return duplicate;

    throw cause;
  }
}
