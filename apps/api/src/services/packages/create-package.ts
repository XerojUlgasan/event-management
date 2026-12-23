import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { createPackageData } from "../../data/packages/create-package.js";
import {
  InvalidCatalogMedia,
  validateCatalogThumbnail,
  replaceCatalogSectionsService,
} from "../catalog-canvas/replace-catalog-sections.js";
import { packageDto } from "./package-response.js";
import { syncCatalogKnowledge } from "../ai/workflows/sync-catalog-knowledge.js";
import { enqueueBackgroundJobService } from "../background-jobs/enqueue-job.js";
import { error, validatePackageStructuredData } from "./package-rules.js";
import { initialOrganizerId } from "../../constants/organizers.js";
import { duplicateTitle, catalogTitle } from "../../utils/catalog-title.js";
import { findCatalogTitleData } from "../../data/catalog/find-catalog-title.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";

export async function createPackageService(
  db: Kysely<DB>,
  content: Content,
  actorId: string,
  organizerId?: string,
) {
  try {
    const outcome = await db.transaction().execute(async (trx) => {
      const title = catalogTitle(content.name);

      if (
        await findCatalogTitleData(
          trx,
          "packages",
          title,
          undefined,
          organizerId,
        )
      )
        return error("A package with this title already exists", 409);

      const now = new Date();
      const referenceError = await validatePackageStructuredData(
        trx,
        content,
        organizerId ?? initialOrganizerId,
      );

      if (referenceError) return referenceError;

      await validateCatalogThumbnail(
        trx,
        actorId,
        content,
        undefined,
        organizerId,
      );
      const row = await createPackageData(
        trx,
        content,
        title.slug,
        now,
        organizerId,
      );
      await replaceCatalogSectionsService(
        trx,
        { kind: "package", id: row.id, organizerId: row.organizer_id },
        content,
        actorId,
        undefined,
        organizerId ? { enforceOrganizerScope: true } : undefined,
      );
      const chunks = await syncCatalogKnowledge(trx, {
        kind: "package",
        id: row.id,
      });

      if (chunks.length)
        await enqueueBackgroundJobService(trx, "embed_package", {
          packageId: row.id,
        });

      return packageDto(
        trx,
        row,
        false,
        undefined,
        organizerId ? { organizerId, includeDrafts: true } : undefined,
      );
    });

    if (!("status" in outcome)) {
      await promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: outcome.id,
      });
    }

    return outcome;
  } catch (cause) {
    const duplicate = duplicateTitle(
      cause,
      "A package with this title already exists",
    );

    if (duplicate) return duplicate;

    if (cause instanceof InvalidCatalogMedia) return error(cause.message, 400);

    throw cause;
  }
}
