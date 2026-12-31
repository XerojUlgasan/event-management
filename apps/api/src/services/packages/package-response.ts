import type { CatalogItem } from "../../data/catalog/catalog-version.js";
import { pinnedCatalog } from "../../data/catalog/catalog-version.js";
import { publishedVenueLocation } from "../../data/venues/published-venue-location.js";
import { sql } from "kysely";
import {
  packageServiceCard,
  packageServiceVersion,
} from "./package-service-card.js";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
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
import type { Database } from "../../data/catalog/catalog-types.js";

export type CatalogResponseOptions = {
  /** Resolve inclusion service names and the linked venue for detail reads. */
  resolveReferences?: boolean;
  /** Include pinned and latest service versions. Never set for public reads. */
  serviceVersions?: boolean;
};

const EMPTY_CONTENTS: PackageContents = { inclusions: [], exclusions: [] };

export const parseContents = (raw: unknown): PackageContents => {
  const parsed = packageContentsSchema.safeParse(raw);

  return parsed.success ? parsed.data : EMPTY_CONTENTS;
};

export const parseAddons = (raw: unknown) => {
  const parsed = packageAddonsSchema.safeParse(raw);

  return parsed.success ? parsed.data : [];
};

export async function resolvePackageDetails(
  db: Database,
  row: CatalogItem<"packages">,
  contents: PackageContents = parseContents(row.contents),
): Promise<PackageDetails> {
  const venue = await (row.venue_id
    ? db
        .selectFrom(pinnedCatalog("venues", "venues"))
        .select([
          "id",
          "slug",
          "name",
          publishedVenueLocation(
            sql.ref("venues.organizer_id"),
            sql.ref("venues.id"),
          ).as("directions"),
          "thumbnail_media_id",
          "fixed_price_pesos",
        ])
        .where("organizer_id", "=", row.organizer_id)
        .where("id", "=", row.venue_id)
        .where("version_id", "=", row.venue_version_id!)
        .where("archived_at", "is", null)
        .executeTakeFirst()
    : Promise.resolve(undefined));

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

      return { type: "note", text: item.text };
    },
  );

  return {
    inclusions,
    venue: venue
      ? {
          id: venue.id,
          name: venue.name,
          slug: venue.slug,
          location: venue.directions?.address ?? null,
          locationPin: venue.directions?.pin ?? null,
          imageUrl: thumbnail(venue.thumbnail_media_id),
          fixedPricePesos: venue.fixed_price_pesos,
        }
      : null,
  };
}

export async function packageDto(
  db: Database,
  row: CatalogItem<"packages">,
  options?: CatalogResponseOptions,
) {
  const thumbnailUrl = row.thumbnail_media_id
    ? `/v1/catalog-media/${row.thumbnail_media_id}`
    : null;
  const contents = parseContents(row.contents);
  const serviceRows = await loadPackageServices(db, [row.version_id]);

  const services = serviceRows.map((service) => ({
    ...packageServiceCard(service),
    ...(options?.serviceVersions ? packageServiceVersion(service) : {}),
  }));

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
    services,
    gallery: galleryDto(row.gallery_media_ids),
    addons: parseAddons(row.addons),
    ...(details ? { details } : {}),
  } satisfies CatalogPackage;
}
