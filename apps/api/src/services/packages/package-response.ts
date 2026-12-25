import { pesosToCentavos } from "@event-management/contracts/money";
import {
  packageAddonsSchema,
  packageContentsSchema,
  type PackageContents,
} from "@event-management/contracts/catalog-service-terms";
import type { Selectable } from "kysely";
import type {
  CatalogPackage,
  PackageDetails,
  ResolvedPackageInclusion,
} from "@event-management/contracts/catalog";
import type { EventType } from "@event-management/contracts/catalog-filters";
import type { Packages } from "../../db/types.js";
import { galleryDto } from "../../utils/catalog-gallery.js";
import { readCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";
import type { Database } from "../../data/catalog-canvas/catalog-canvas-types.js";

export type CatalogResponseOptions = {
  organizerId?: string;
  includeDrafts?: boolean;
  /** Resolve inclusion service names and the linked venue for detail reads. */
  resolveReferences?: boolean;
};

const EMPTY_CONTENTS: PackageContents = { inclusions: [], exclusions: [] };

const parseContents = (raw: unknown): PackageContents => {
  const parsed = packageContentsSchema.safeParse(raw);

  return parsed.success ? parsed.data : EMPTY_CONTENTS;
};

export const parseAddons = (raw: unknown) => {
  const parsed = packageAddonsSchema.safeParse(raw);

  return parsed.success ? parsed.data : [];
};

export async function resolvePackageDetails(
  db: Database,
  row: Selectable<Packages>,
  contents: PackageContents = parseContents(row.contents),
): Promise<PackageDetails> {
  const serviceIds = contents.inclusions.flatMap((item) =>
    item.type === "service" ? [item.service_id] : [],
  );

  const [services, venue] = await Promise.all([
    serviceIds.length
      ? db
          .selectFrom("services")
          .select(["id", "slug", "name", "thumbnail_media_id"])
          .where("organizer_id", "=", row.organizer_id)
          .where("id", "in", serviceIds)
          .where("archived_at", "is", null)
          .execute()
      : Promise.resolve([]),
    row.venue_id
      ? db
          .selectFrom("venues")
          .select([
            "id",
            "slug",
            "name",
            "location",
            "thumbnail_media_id",
            "fixed_price_pesos",
          ])
          .where("organizer_id", "=", row.organizer_id)
          .where("id", "=", row.venue_id)
          .where("archived_at", "is", null)
          .executeTakeFirst()
      : Promise.resolve(undefined),
  ]);

  const byId = new Map(services.map((service) => [service.id, service]));

  const thumbnail = (id: string | null) =>
    id ? `/v1/catalog-media/${id}` : null;

  const inclusions: ResolvedPackageInclusion[] = contents.inclusions.map(
    (item) => {
      if (item.type === "item")
        return {
          type: "item",
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
        };

      if (item.type === "note") return { type: "note", text: item.text };

      const service = byId.get(item.service_id);

      return {
        type: "service",
        serviceId: item.service_id,
        name: service?.name ?? null,
        slug: service?.slug ?? null,
        imageUrl: thumbnail(service?.thumbnail_media_id ?? null),
        ...(item.pax !== undefined ? { pax: item.pax } : {}),
        ...(item.minutes !== undefined ? { minutes: item.minutes } : {}),
      };
    },
  );

  return {
    inclusions,
    venue: venue
      ? {
          id: venue.id,
          name: venue.name,
          slug: venue.slug,
          location: venue.location,
          imageUrl: thumbnail(venue.thumbnail_media_id),
          fixedPricePesos: venue.fixed_price_pesos,
        }
      : null,
  };
}

export async function packageDto(
  db: Database,
  row: Selectable<Packages>,
  publicRead = false,
  resolvedSections?: Awaited<ReturnType<typeof readCatalogSectionsService>>,
  options?: CatalogResponseOptions,
) {
  const organizerId =
    options?.organizerId ?? (publicRead ? row.organizer_id : undefined);
  const sections =
    resolvedSections ??
    (await readCatalogSectionsService(
      db,
      {
        kind: "package",
        id: row.id,
      },
      organizerId,
      options?.includeDrafts ? { includeDrafts: true } : undefined,
    ));
  const thumbnailUrl = row.thumbnail_media_id
    ? `/v1/catalog-media/${row.thumbnail_media_id}`
    : null;
  const contents = parseContents(row.contents);
  const details = options?.resolveReferences
    ? await resolvePackageDetails(db, row, contents)
    : undefined;

  return {
    id: row.id,
    slug: row.slug,
    packageType: row.package_type as "catalog" | "custom",
    customForBookingRequestId: row.custom_for_booking_request_id,
    name: row.name,
    maxGuests: row.max_guests,
    price: {
      kind: "fixed",
      currency: "PHP",
      amountMinor: pesosToCentavos(row.price),
    },
    sections,
    description: row.description,
    imageUrl: thumbnailUrl,
    archivedAt: row.archived_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    publishedAt: row.published_at?.toISOString() ?? null,
    eventType: (row.event_type as EventType | null) ?? null,
    durationMinutes: row.duration_minutes,
    defaultDownPaymentMinor:
      row.default_down_payment_minor === null
        ? null
        : Number(row.default_down_payment_minor),
    venueId: row.venue_id,
    venueIsOptional: row.venue_is_optional,
    contents,
    gallery: galleryDto(row.gallery_media_ids),
    addons: parseAddons(row.addons),
    ...(details ? { details } : {}),
  } satisfies CatalogPackage;
}
