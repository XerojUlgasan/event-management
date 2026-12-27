import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { ServiceContent } from "../../controllers/services/schemas.js";
import { lockServiceData } from "../../data/services/lock-service.js";
import { updateServiceData } from "../../data/services/update-service.js";
import { error, nextUpdate } from "../packages/package-rules.js";
import { servicePricingTerms } from "../../data/services/service-columns.js";
import {
  servicePricingTermsInputSchema,
  validatePackageServiceTerms,
} from "@event-management/contracts/catalog-service-terms";
import { serviceDto } from "./service-response.js";
import { syncCatalogKnowledge } from "../ai/workflows/sync-catalog-knowledge.js";
import { enqueueBackgroundJobService } from "../background-jobs/enqueue-job.js";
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
  data: ServiceContent & { expectedUpdatedAt: string },
  actorId: string,
  organizerId?: string,
) {
  let previousMedia: string[] = [];

  try {
    const outcome = await db.transaction().execute(async (trx) => {
      const current = await lockServiceData(trx, id, organizerId);

      if (!current) return error("Service not found", 404);

      if (current.archived_at)
        return error("Archived services cannot be edited", 409);

      if (current.updated_at.toISOString() !== data.expectedUpdatedAt)
        return error("Service changed. Refresh and try again", 409);

      // Clients that omit these fields keep the stored values.
      const content = {
        ...data,
        minimumPax:
          data.minimumPax === undefined ? current.minimum_pax : data.minimumPax,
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

      const allPackageTerms = await trx
        .selectFrom("package_services as ps")
        .innerJoin("packages as p", "p.id", "ps.package_id")
        .selectAll("ps")
        .select(["p.id", "p.name"])
        .where("ps.organizer_id", "=", current.organizer_id)
        .where("ps.service_id", "=", id)
        .orderBy("p.id")
        .execute();
      if (
        current.pricing_mode !== "rate" &&
        pricing.data.pricingMode === "rate" &&
        allPackageTerms.length
      )
        return error(
          `This service is included in: ${allPackageTerms.map((pkg) => pkg.name).join(", ")}`,
          409,
        );
      const incompatible = allPackageTerms.filter(
        (pkg) =>
          validatePackageServiceTerms(pricing.data, {
            serviceId: pkg.service_id,
            includedPax: pkg.included_pax,
            includedMinutes: pkg.included_minutes,
            allowExtraGuests: pkg.allow_extra_guests,
            extraPaxRateMinor:
              pkg.extra_pax_rate_minor === null
                ? null
                : Number(pkg.extra_pax_rate_minor),
            allowExtraHours: pkg.allow_extra_hours,
            extraHourRateMinor:
              pkg.extra_hour_rate_minor === null
                ? null
                : Number(pkg.extra_hour_rate_minor),
            sortOrder: pkg.sort_order,
          }).length > 0,
      );
      if (incompatible.length)
        return error(
          `This service has incompatible terms in: ${incompatible.map((pkg) => pkg.name).join(", ")}. Remove it from those packages first.`,
          400,
        );

      const title = catalogTitle(data.name);

      if (organizerId) title.slug = current.slug;

      if (await findCatalogTitleData(trx, "services", title, id, organizerId))
        return error("A service with this title already exists", 409);

      const now = nextUpdate(current.updated_at);
      await validateCatalogImages(trx, actorId, data, current, organizerId);
      const row = await updateServiceData(
        trx,
        id,
        content,
        title.slug,
        now,
        organizerId,
      );

      if (
        current.pricing_mode !== row.pricing_mode ||
        current.rate_unit !== row.rate_unit ||
        current.base_price_minor !== row.base_price_minor ||
        current.included_pax !== row.included_pax ||
        current.included_minutes !== row.included_minutes ||
        current.extra_pax_rate_minor !== row.extra_pax_rate_minor ||
        current.extra_hour_rate_minor !== row.extra_hour_rate_minor ||
        current.maximum_pax !== row.maximum_pax ||
        current.maximum_minutes !== row.maximum_minutes ||
        current.minimum_pax !== row.minimum_pax
      ) {
        for (const pkg of allPackageTerms) {
          // The worker syncs knowledge after commit. Do not lock a package
          // while holding the service: package saves lock in the opposite order.
          await enqueueBackgroundJobService(
            trx,
            "embed_package",
            { packageId: pkg.id },
            current.organizer_id,
          );
        }
      }

      if (current.thumbnail_media_id)
        previousMedia.push(current.thumbnail_media_id);

      previousMedia.push(...current.gallery_media_ids);

      const chunks = await syncCatalogKnowledge(trx, { kind: "service", id });

      if (chunks.length)
        await enqueueBackgroundJobService(trx, "embed_service", {
          serviceId: id,
        });

      return serviceDto(row);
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
