import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { createServiceData } from "../../data/services/create-service.js";
import { serviceAdminDto } from "./service-response.js";
import { syncCatalogKnowledge } from "../ai/workflows/sync-catalog-knowledge.js";
import { enqueueBackgroundJobService } from "../background-jobs/enqueue-job.js";
import {
  InvalidCatalogMedia,
  validateCatalogThumbnail,
  replaceCatalogSectionsService,
} from "../catalog-canvas/replace-catalog-sections.js";
import { error } from "../packages/package-rules.js";
import { effectiveServicePricing } from "../../data/services/service-columns.js";
import { servicePricingTermsSchema } from "@event-management/contracts/catalog-service-terms";
import { duplicateTitle, catalogTitle } from "../../utils/catalog-title.js";
import { findCatalogTitleData } from "../../data/catalog/find-catalog-title.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";

export async function createServiceService(
  db: Kysely<DB>,
  data: ServiceContent,
  actorId: string,
  organizerId?: string,
) {
  if (
    !data.sections?.some((s) =>
      s.widgets.some((w) => w.type === "photo" && w.media),
    )
  )
    return error("A service photo is required", 400);

  const pricing = servicePricingTermsSchema.safeParse(
    effectiveServicePricing(data),
  );

  if (!pricing.success)
    return error(
      pricing.error.issues.map((issue) => issue.message).join("; "),
      400,
    );

  try {
    const outcome = await db.transaction().execute(async (trx) => {
      const title = catalogTitle(data.name);

      if (
        await findCatalogTitleData(
          trx,
          "services",
          title,
          undefined,
          organizerId,
        )
      )
        return error("A service with this title already exists", 409);

      await validateCatalogThumbnail(
        trx,
        actorId,
        data,
        undefined,
        organizerId,
      );
      const row = await createServiceData(trx, data, title.slug, organizerId);
      await replaceCatalogSectionsService(
        trx,
        { kind: "service", id: row.id, organizerId: row.organizer_id },
        { sections: data.sections ?? [] },
        actorId,
        undefined,
        organizerId ? { enforceOrganizerScope: true } : undefined,
      );
      const chunks = await syncCatalogKnowledge(trx, {
        kind: "service",
        id: row.id,
      });

      if (chunks.length)
        await enqueueBackgroundJobService(trx, "embed_service", {
          serviceId: row.id,
        });

      return serviceAdminDto(
        trx,
        row,
        false,
        undefined,
        organizerId ? { organizerId, includeDrafts: true } : undefined,
      );
    });

    if (!("status" in outcome)) {
      await promoteOwnerCatalogMediaService(db, {
        kind: "service",
        id: outcome.id,
      });
    }

    return outcome;
  } catch (cause) {
    const duplicate = duplicateTitle(
      cause,
      "A service with this title already exists",
    );

    if (duplicate) return duplicate;

    if (cause instanceof InvalidCatalogMedia) return error(cause.message, 400);

    throw cause;
  }
}
