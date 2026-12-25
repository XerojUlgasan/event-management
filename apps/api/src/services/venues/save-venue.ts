import { sql, type Kysely, type Selectable } from "kysely";
import type { VenueInput } from "@event-management/contracts/organizer-catalog";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { DB, JsonValue, Venues } from "../../db/types.js";
import type { Database } from "../../data/catalog-canvas/catalog-canvas-types.js";
import { lockVenueData } from "../../data/venues/venue-queries.js";
import { lockCatalogMediaSetData } from "../../data/catalog-media/lock-catalog-media.js";
import { hasCatalogMediaReferenceData } from "../../data/catalog-media/has-catalog-media-reference.js";
import { catalogTitle, duplicateTitle } from "../../utils/catalog-title.js";
import {
  canvasMediaIds,
  storedCanvasWidget,
} from "../../utils/catalog-canvas.js";
import { serviceError } from "../../utils/service-result.js";
import { galleryDto, galleryIds } from "../../utils/catalog-gallery.js";
import { nextUpdate } from "../packages/package-rules.js";
import { resolveCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";
import { catalogCard } from "./organizer-catalog.js";
import { houseRulesSchema } from "@event-management/contracts/catalog-service-terms";

export async function adminVenueDto(db: Database, venue: Selectable<Venues>) {
  const houseRules = houseRulesSchema.safeParse(venue.house_rules);

  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  return {
    ...catalogCard(venue),
    gallery: galleryDto(venue.gallery_media_ids),
    fixedPricePesos: venue.fixed_price_pesos,
    includedMinutes: venue.included_minutes,
    overtimeRateMinor: minor(venue.overtime_rate_minor),
    setupMinutes: venue.setup_minutes,
    cleanupMinutes: venue.cleanup_minutes,
    houseRules: houseRules.success ? houseRules.data : [],
    updatedAt: venue.updated_at.toISOString(),
    sections: await resolveCatalogSectionsService(
      db,
      venue.canvas,
      venue.organizer_id,
    ),
  };
}

export async function saveVenueService(
  db: Kysely<DB>,
  organizerId: string,
  actorId: string,
  input: VenueInput,
  edit?: { id: string; expectedUpdatedAt: string },
) {
  const sections = storedSectionsSchema.parse(
    input.sections.map((section) => ({
      ...section,
      id: section.id.toLowerCase(),
      widgets: section.widgets.map((widget) =>
        storedCanvasWidget(widget, widget.media?.id?.toLowerCase() ?? null),
      ),
    })),
  );

  const mediaIds = canvasMediaIds(sections);

  if (!edit && !input.thumbnailMediaId)
    return serviceError("Choose a card thumbnail.", 400);

  if (
    input.published &&
    !sections.some(({ widgets }) =>
      widgets.some((widget) => widget.type === "photo" && widget.mediaId),
    )
  )
    return serviceError("Add a photo before publishing this venue.", 400);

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

      const previousMedia = previous
        ? canvasMediaIds(storedSectionsSchema.parse(previous.canvas))
        : [];

      if (previous?.thumbnail_media_id)
        previousMedia.push(previous.thumbnail_media_id);

      previousMedia.push(...(previous?.gallery_media_ids ?? []));

      const previousIds = new Set(previousMedia);
      const thumbnailId =
        input.thumbnailMediaId === undefined
          ? (previous?.thumbnail_media_id ?? null)
          : (input.thumbnailMediaId?.toLowerCase() ?? null);
      const requestedIds = new Set(mediaIds);

      if (thumbnailId) requestedIds.add(thumbnailId);

      const gallery =
        galleryIds(input.galleryMediaIds) ?? previous?.gallery_media_ids ?? [];

      for (const id of gallery) requestedIds.add(id);

      const ids = [...new Set([...previousIds, ...requestedIds])];
      const byId = await lockCatalogMediaSetData(trx, ids, organizerId);

      for (const id of requestedIds) {
        const asset = byId.get(id);

        const mismatchedKind = sections.some(({ widgets }) =>
          widgets.some(
            (widget) =>
              widget.mediaId === id &&
              asset?.kind !== (widget.type === "video" ? "video" : "image"),
          ),
        );

        if (
          !asset ||
          asset.source !== "upload" ||
          ((id === thumbnailId || gallery.includes(id)) &&
            asset.kind !== "image") ||
          mismatchedKind
        )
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
        location: input.location,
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
        thumbnail_media_id: thumbnailId,
        gallery_media_ids: gallery,
        canvas: sql<JsonValue>`${JSON.stringify(sections)}::jsonb`,
        published_at: input.published
          ? (previous?.published_at ?? new Date())
          : null,
      };
      const row = previous
        ? await trx
            .updateTable("venues")
            .set({
              ...values,
              updated_at: nextUpdate(previous.updated_at),
            })
            .where("id", "=", previous.id)
            .where("organizer_id", "=", organizerId)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto("venues")
            .values({
              ...values,
              organizer_id: organizerId,
              slug: catalogTitle(input.name).slug,
            })
            .returningAll()
            .executeTakeFirstOrThrow();

      return {
        venue: await adminVenueDto(trx, row),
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
