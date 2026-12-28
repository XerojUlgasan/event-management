import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { lockServiceData } from "../../data/services/lock-service.js";
import { updateServiceData } from "../../data/services/update-service.js";
import { error, nextUpdate } from "../packages/package-rules.js";
import { servicePricingTerms } from "../../data/services/service-columns.js";
import { servicePricingTermsInputSchema } from "@event-management/contracts/catalog-service-terms";
import { serviceDto } from "./service-response.js";
import { listStandaloneServicePackagesData } from "../../data/catalog/structured-catalog-references.js";
import {
  InvalidCatalogMedia,
  validateCatalogImages,
} from "../catalog-media/validate-catalog-images.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { duplicateTitle, catalogTitle } from "../../utils/catalog-title.js";
import { findCatalogTitleData } from "../../data/catalog/find-catalog-title.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";

export async function updateServiceService(
  db: Kysely<DB>,
  id: string,
  data: ServiceContent & {
    expectedUpdatedAt: string;
    confirmedPackageIds?: string[];
  },
  actorId: string,
  organizerId?: string,
): Promise<
  | ReturnType<typeof serviceDto>
  | ReturnType<typeof error>
  | (ReturnType<typeof error> & {
      code: "PACKAGES_AFFECTED";
      packages: { id: string; name: string }[];
    })
> {
  let previousMedia: string[] = [];

  try {
    const outcome = await db.transaction().execute(async (trx) => {
      const current = await lockServiceData(trx, id, organizerId);

      if (!current) return error("Service not found", 404);

      if (current.archived_at)
        return error("Archived services cannot be edited", 409);

      if (current.updated_at.toISOString() !== data.expectedUpdatedAt)
        return error("Service changed. Refresh and try again", 409);

      // Clients that omit the rate unit keep the stored value.
      const content = {
        ...data,
        rateUnit:
          data.rateUnit === undefined
            ? (current.rate_unit as "pax" | "hour" | null)
            : data.rateUnit,
      };
      const pricing = servicePricingTermsInputSchema.safeParse(
        servicePricingTerms(content),
      );

      if (!pricing.success)
        return error(
          pricing.error.issues.map((issue) => issue.message).join("; "),
          400,
        );

      const title = catalogTitle(data.name);

      if (organizerId) title.slug = current.slug;

      if (await findCatalogTitleData(trx, "services", title, id, organizerId))
        return error("A service with this title already exists", 409);

      const now = nextUpdate(current.updated_at);
      await validateCatalogImages(trx, actorId, data, current, organizerId);

      // The row lock above blocks package saves that would add this service, so
      // no unseen package can join the list. With none left, nothing to confirm.
      const affected = await listStandaloneServicePackagesData(
        trx,
        current.organizer_id,
        id,
      );

      const confirmed = new Set(
        data.confirmedPackageIds?.map((value) => value.toLowerCase()),
      );

      if (
        affected.length > 0 &&
        (confirmed.size !== affected.length ||
          !affected.every((pkg) => confirmed.has(pkg.id.toLowerCase())))
      )
        return {
          ...error("Confirm the packages that use this service", 409),
          code: "PACKAGES_AFFECTED" as const,
          packages: affected,
        };

      const row = await updateServiceData(
        trx,
        current,
        content,
        title.slug,
        now,
      );

      if (current.thumbnail_media_id)
        previousMedia.push(current.thumbnail_media_id);

      previousMedia.push(...current.gallery_media_ids);

      return serviceDto(row, { versioned: true });
    });

    if (!("status" in outcome)) {
      await promoteOwnerCatalogMediaService(db, { kind: "service", id });
      await cleanupCatalogMediaService(db, previousMedia);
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
