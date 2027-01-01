import { randomUUID } from "node:crypto";
import type { CatalogItem } from "../../data/catalog/catalog-version.js";
import { sql, type Kysely } from "kysely";
import type { VenueInput } from "@event-management/contracts/organizer-catalog";
import type { DB, JsonValue } from "../../db/types.js";
import { lockVenueData } from "../../data/venues/venue-queries.js";
import { venuePinCoordinates, venuePoint } from "../../data/venues/venue-point.js";
import { lockCatalogMediaSetData } from "../../data/catalog-media/lock-catalog-media.js";
import { hasCatalogMediaReferenceData } from "../../data/catalog-media/has-catalog-media-reference.js";
import { catalogTitle, duplicateTitle } from "../../utils/catalog-title.js";
import { serviceError } from "../../utils/service-result.js";
import { galleryDto, galleryIds } from "../../utils/catalog-gallery.js";
import { nextUpdate } from "../packages/package-rules.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";
import { catalogCard } from "./organizer-catalog.js";
import { resolveVenueLocation } from "./venue-location.js";
import { houseRulesSchema } from "@event-management/contracts/catalog-service-terms";

export function adminVenueDto(venue: CatalogItem<"venues">) {
  const houseRules = houseRulesSchema.safeParse(venue.house_rules);

  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  return {
    ...catalogCard(venue),
    locationPin: venue.location_pin,
    gallery: galleryDto(venue.gallery_media_ids),
    fixedPricePesos: venue.fixed_price_pesos,
    includedMinutes: venue.included_minutes,
    overtimeRateMinor: minor(venue.overtime_rate_minor),
    setupMinutes: venue.setup_minutes,
    cleanupMinutes: venue.cleanup_minutes,
    houseRules: houseRules.success ? houseRules.data : [],
    updatedAt: venue.updated_at.toISOString(),
  };
}

export async function saveVenueService(
  db: Kysely<DB>,
  organizerId: string,
  actorId: string,
  input: VenueInput,
  edit?: { id: string; expectedUpdatedAt: string },
) {
  if (!edit && !input.thumbnailMediaId)
    return serviceError("Choose a card thumbnail.", 400);

  try {
    const result = await db.transaction().execute(async (trx) => {
      const previous = edit
        ? await lockVenueData(trx, organizerId, edit.id)
        : undefined;

      if (edit && !previous) return serviceError("Venue not found.", 404);

      if (
        edit &&
        previous &&
        previous.updated_at.toISOString() !== edit.expectedUpdatedAt
      )
        return serviceError(
          "This venue changed. Reopen it before saving.",
          409,
        );

      if (
        !Number.isInteger(input.maxGuests) ||
        input.maxGuests == null ||
        input.maxGuests <= 0
      )
        return serviceError(
          "Venue capacity must be a positive whole number.",
          400,
        );

      if (previous) {
        const affected = await sql<{ name: string }>`
          select pv.name from packages p
          join package_versions pv on pv.id = p.current_version_id and pv.organizer_id = p.organizer_id
          join package_version_venues pvv on pvv.package_version_id = pv.id and pvv.organizer_id = p.organizer_id
          where p.organizer_id = ${organizerId} and pvv.venue_id = ${previous.id}
            and p.deleted_at is null and pv.max_guests > ${input.maxGuests}
          order by pv.name`.execute(trx);

        if (affected.rows.length)
          return serviceError(
            `Venue capacity is too small for: ${affected.rows.map((row) => row.name).join(", ")}`,
            400,
          );
      }

      const previousMedia = [...(previous?.gallery_media_ids ?? [])];

      if (previous?.thumbnail_media_id)
        previousMedia.push(previous.thumbnail_media_id);

      const previousIds = new Set(previousMedia);
      const thumbnailId =
        input.thumbnailMediaId === undefined
          ? (previous?.thumbnail_media_id ?? null)
          : (input.thumbnailMediaId?.toLowerCase() ?? null);

      if (input.published && !thumbnailId)
        return serviceError("Add a photo before publishing this venue.", 400);

      const location = resolveVenueLocation(input, previous);

      if ("status" in location) return location;

      const gallery =
        galleryIds(input.galleryMediaIds) ?? previous?.gallery_media_ids ?? [];
      const requestedIds = new Set(gallery);

      if (thumbnailId) requestedIds.add(thumbnailId);

      const ids = [...new Set([...previousIds, ...requestedIds])];
      const byId = await lockCatalogMediaSetData(trx, ids, organizerId);

      for (const id of requestedIds) {
        const asset = byId.get(id);

        if (!asset || asset.source !== "upload" || asset.kind !== "image")
          return serviceError("Selected media is unavailable.", 400);

        if (
          !previousIds.has(id) &&
          (asset.created_by !== actorId ||
            (await hasCatalogMediaReferenceData(trx, id)))
        )
          return serviceError("Selected media is unavailable.", 400);
      }

      const values = {
        name: input.name,
        description: input.description,
        location: location.location,
        location_point: venuePoint(location.pin),
        max_guests: input.maxGuests,
        fixed_price_pesos:
          input.fixedPricePesos === undefined
            ? (previous?.fixed_price_pesos ?? null)
            : input.fixedPricePesos,
        included_minutes:
          input.includedMinutes === undefined
            ? (previous?.included_minutes ?? null)
            : input.includedMinutes,
        overtime_rate_minor:
          input.overtimeRateMinor === undefined
            ? (previous?.overtime_rate_minor ?? null)
            : input.overtimeRateMinor,
        setup_minutes:
          input.setupMinutes === undefined
            ? (previous?.setup_minutes ?? null)
            : input.setupMinutes,
        cleanup_minutes:
          input.cleanupMinutes === undefined
            ? (previous?.cleanup_minutes ?? null)
            : input.cleanupMinutes,
        house_rules:
          input.houseRules === undefined
            ? previous
              ? sql<JsonValue>`${JSON.stringify(previous.house_rules)}::jsonb`
              : sql<JsonValue>`'[]'::jsonb`
            : sql<JsonValue>`${JSON.stringify(input.houseRules)}::jsonb`,
        published_at: input.published
          ? (previous?.published_at ?? new Date())
          : null,
      };
      const versionId = randomUUID();
      const now = previous ? nextUpdate(previous.updated_at) : new Date();
      const identity = {
        thumbnail_media_id: thumbnailId,
        gallery_media_ids: gallery,
        current_version_id: versionId,
        updated_at: now,
      };
      const row = previous
        ? await trx
            .updateTable("venues")
            .set(identity)
            .where("id", "=", previous.id)
            .where("organizer_id", "=", organizerId)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto("venues")
            .values({
              ...identity,
              organizer_id: organizerId,
              slug: catalogTitle(input.name).slug,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
      const {
        id: version_id,
        venue_id: _venueId,
        ...details
      } = await trx
        .insertInto("venue_versions")
        .values({
          ...values,
          id: versionId,
          organizer_id: organizerId,
          venue_id: row.id,
          version_no: (previous?.version_no ?? 0) + 1,
          created_at: now,
        })
        .returningAll()
        .returning(venuePinCoordinates("location_point").as("location_pin"))
        .executeTakeFirstOrThrow();

      return {
        venue: adminVenueDto({ ...details, ...row, version_id }),
        removed: [...previousIds].filter(
          (id) => byId.has(id) && !requestedIds.has(id),
        ),
      };
    });

    if ("status" in result) return result;

    await cleanupCatalogMediaService(db, result.removed);
    await promoteOwnerCatalogMediaService(db, {
      kind: "venue",
      id: result.venue.id,
    });

    return result.venue;
  } catch (cause) {
    const duplicate = duplicateTitle(
      cause,
      "A venue with this name already exists.",
    );

    if (duplicate) return duplicate;

    throw cause;
  }
}
