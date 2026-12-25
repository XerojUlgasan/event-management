import { randomUUID } from "node:crypto";
import { CATALOG_COLUMNS } from "@event-management/contracts/catalog";
import {
  sectionsSchema,
  storedSectionsSchema,
} from "@event-management/contracts/catalog-canvas";
import type { z } from "zod";
import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { CanvasOwner } from "../../data/catalog-canvas/catalog-canvas-types.js";
import {
  readStoredCanvasData,
  lockCanvasServiceData,
  lockCanvasPackageData,
  updateStoredCanvasData,
} from "../../data/catalog-canvas/catalog-canvas-queries.js";
import { initialOrganizerId } from "../../constants/organizers.js";
import { hasCatalogMediaReferenceData } from "../../data/catalog-media/has-catalog-media-reference.js";
import { lockCatalogMediaSetData } from "../../data/catalog-media/lock-catalog-media.js";
import { createCatalogMediaData } from "../../data/catalog-media/create-catalog-media.js";
import {
  canvasMediaIds,
  storedCanvasWidget,
} from "../../utils/catalog-canvas.js";
import { galleryIds } from "../../utils/catalog-gallery.js";
import { listCatalogMediaIdsService } from "./read-catalog-sections.js";
import {
  findMediaOwnersData,
  listOwnerMediaIdsData,
} from "../../data/catalog-media/catalog-media-ownership.js";

export class InvalidCatalogMedia extends Error {}

function canvasUploadIds(sections: z.infer<typeof sectionsSchema>) {
  return [
    ...new Set(
      sections.flatMap((section) =>
        section.widgets.flatMap((widget) =>
          widget.media?.source === "upload" && widget.media.id
            ? [widget.media.id.toLowerCase()]
            : [],
        ),
      ),
    ),
  ].sort();
}

// Legacy package and service writes run under the initial organizer.
export async function validateCatalogImages(
  db: Transaction<DB>,
  actorId: string,
  content: {
    thumbnailMediaId?: string | null;
    galleryMediaIds?: string[];
    sections?: z.infer<typeof sectionsSchema>;
  },
  current?: {
    organizer_id: string;
    thumbnail_media_id: string | null;
    gallery_media_ids: string[];
    canvas: unknown;
  },
  organizerId?: string,
) {
  const thumbnail = content.thumbnailMediaId?.toLowerCase();
  const newThumbnail =
    thumbnail && thumbnail !== current?.thumbnail_media_id
      ? thumbnail
      : undefined;
  const gallery = galleryIds(content.galleryMediaIds) ?? [];
  const previousGallery = current?.gallery_media_ids ?? [];

  const addedGallery = gallery.filter((id) => !previousGallery.includes(id));

  if (!newThumbnail && !addedGallery.length) return;

  // Media this listing already holds can be reused as its cover or gallery.
  const owned = new Set([
    ...(current
      ? canvasMediaIds(storedSectionsSchema.parse(current.canvas))
      : []),
    ...previousGallery,
    ...(current?.thumbnail_media_id ? [current.thumbnail_media_id] : []),
  ]);

  // Lock all affected uploads in the same order before the listing is written.
  const assets = await lockCatalogMediaSetData(
    db,
    [
      ...new Set([
        ...(thumbnail ? [thumbnail] : []),
        ...gallery,
        ...owned,
        ...canvasUploadIds(content.sections ?? []),
      ]),
    ],
    organizerId ?? current?.organizer_id ?? initialOrganizerId,
  );

  const requested = [
    ...(newThumbnail
      ? [{ id: newThumbnail, message: "Selected thumbnail is unavailable" }]
      : []),
    ...addedGallery.map((id) => ({
      id,
      message: "Selected gallery photo is unavailable",
    })),
  ];

  for (const { id, message } of requested) {
    const asset = assets.get(id);

    if (
      !asset ||
      asset.kind !== "image" ||
      asset.source !== "upload" ||
      (!owned.has(id) &&
        (asset.created_by !== actorId ||
          (await hasCatalogMediaReferenceData(db, id))))
    )
      throw new InvalidCatalogMedia(message);
  }
}

export type ReplaceCatalogSectionsOptions = {
  enforceOrganizerScope?: boolean;
};

export async function replaceCatalogSectionsService(
  db: Transaction<DB>,
  owner: CanvasOwner & {
    previousThumbnailId?: string | null;
    previousGalleryIds?: string[];
  },
  content: {
    sections: z.infer<typeof sectionsSchema>;
  },
  actorId: string,
  sourcePackageId?: string,
  options?: ReplaceCatalogSectionsOptions,
) {
  const scopedOrganizerId = options?.enforceOrganizerScope
    ? owner.organizerId
    : undefined;

  if (options?.enforceOrganizerScope && !scopedOrganizerId)
    throw new Error("Organizer scope is required for catalog writes");

  const previous = await readStoredCanvasData(db, owner);
  const baseline = sourcePackageId
    ? await readStoredCanvasData(db, { kind: "package", id: sourcePackageId })
    : previous;

  if (
    owner.kind === "service" &&
    content.sections.some((section) =>
      section.widgets.some((widget) => widget.serviceTerms !== undefined),
    )
  )
    throw new InvalidCatalogMedia(
      "Package service terms are not allowed on service pages",
    );

  const existing = new Set(
    baseline.flatMap((s) =>
      s.widgets.flatMap((w) =>
        w.type === "service" && w.serviceId
          ? [`${w.id.toLowerCase()}:${w.serviceId}`]
          : [],
      ),
    ),
  );

  const refs = content.sections.flatMap((s) =>
    s.widgets.filter((w) => w.type === "service" && w.serviceId),
  );

  const serviceIds = [
    ...new Set([
      ...refs.flatMap((w) => (w.serviceId ? [w.serviceId.toLowerCase()] : [])),
    ]),
  ].sort();

  for (const id of serviceIds) {
    const service = await lockCanvasServiceData(db, id, scopedOrganizerId);

    if (scopedOrganizerId !== undefined && !service)
      throw new InvalidCatalogMedia("Selected service is unavailable");

    if (
      (!service || service.archived_at) &&
      refs.some(
        (w) =>
          w.serviceId?.toLowerCase() === id &&
          !existing.has(`${w.id.toLowerCase()}:${id}`),
      )
    )
      throw new InvalidCatalogMedia("Selected service is unavailable");
  }

  const existingPackages = new Set(
    baseline.flatMap((section) =>
      section.widgets.flatMap((widget) =>
        widget.type === "package" && widget.packageId
          ? [`${widget.id.toLowerCase()}:${widget.packageId}`]
          : [],
      ),
    ),
  );

  const packageRefs = content.sections.flatMap((section) =>
    section.widgets.filter(
      (widget) => widget.type === "package" && widget.packageId,
    ),
  );

  const packageIds = [
    ...new Set(
      packageRefs.flatMap((widget) =>
        widget.packageId ? [widget.packageId.toLowerCase()] : [],
      ),
    ),
  ].sort();

  for (const id of packageIds) {
    const item = await lockCanvasPackageData(db, id, scopedOrganizerId);

    if (scopedOrganizerId !== undefined && !item)
      throw new InvalidCatalogMedia("Selected package is unavailable");

    if (
      (!item || item.archived_at || item.package_type !== "catalog") &&
      packageRefs.some(
        (widget) =>
          widget.packageId?.toLowerCase() === id &&
          !existingPackages.has(`${widget.id.toLowerCase()}:${id}`),
      )
    )
      throw new InvalidCatalogMedia("Selected package is unavailable");
  }

  const previousMediaIds = await listCatalogMediaIdsService(db, owner);

  const uploadIds = canvasUploadIds(content.sections);

  // Include the existing canvas and dedicated thumbnail before taking any
  // media lock, so attachment, relocation and cleanup acquire them in ID order.
  const ownerMediaIds = await listOwnerMediaIdsData(db, owner);

  const assets = await lockCatalogMediaSetData(
    db,
    [...uploadIds, ...ownerMediaIds],
    owner.organizerId,
  );

  for (const id of uploadIds) {
    const media = assets.get(id);

    if (!media || media.source !== "upload")
      throw new InvalidCatalogMedia("Uploaded media is unavailable");

    const { packages, services, venues } = await findMediaOwnersData(db, id);

    if (
      !previousMediaIds.includes(id) &&
      owner.previousThumbnailId !== id &&
      !owner.previousGalleryIds?.includes(id) &&
      media.created_by !== actorId
    )
      throw new InvalidCatalogMedia(
        "Uploaded media belongs to another administrator",
      );

    if (
      venues.length ||
      packages.some((r) => owner.kind !== "package" || r.id !== owner.id) ||
      services.some((r) => owner.kind !== "service" || r.id !== owner.id)
    )
      throw new InvalidCatalogMedia(
        "Uploaded media already belongs to another catalog canvas",
      );

    if (
      content.sections
        .flatMap((s) => s.widgets)
        .some(
          (w) =>
            w.media?.source === "upload" &&
            w.media.id?.toLowerCase() === id &&
            w.media.kind !== media.kind,
        )
    )
      throw new InvalidCatalogMedia(
        "Uploaded media kind does not match the widget",
      );
  }

  const sections = [];

  for (const section of content.sections) {
    const widgets = [];

    for (const inputWidget of section.widgets) {
      const { media } = inputWidget;
      let mediaId: string | null = null;

      if (media?.source === "upload") {
        if (!media.id)
          throw new InvalidCatalogMedia("Uploaded media is unavailable");

        mediaId = media.id.toLowerCase();
      } else if (media) {
        mediaId = randomUUID();
        await createCatalogMediaData(db, {
          id: mediaId,
          kind: media.kind,
          source: media.source,
          url: media.url,
          created_by: actorId,
          ...(owner.organizerId ? { organizer_id: owner.organizerId } : {}),
        });
      }

      widgets.push(storedCanvasWidget(inputWidget, mediaId));
    }

    sections.push({
      id: section.id.toLowerCase(),
      title: section.title,
      widgets,
      ...(section.columns === CATALOG_COLUMNS
        ? { columns: CATALOG_COLUMNS }
        : {}),
    });
  }

  const validatedSections = storedSectionsSchema.parse(sections);
  await updateStoredCanvasData(db, owner, validatedSections);

  return previousMediaIds;
}
