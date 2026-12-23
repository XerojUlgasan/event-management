import { pesosToCentavos } from "@event-management/contracts/money";
import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";
import type { Selectable } from "kysely";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import type { EventType } from "@event-management/contracts/catalog-filters";
import type { Packages } from "../../db/types.js";
import { readCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";
import type { Database } from "../../data/catalog-canvas/catalog-canvas-types.js";

export type CatalogResponseOptions = {
  organizerId?: string;
  includeDrafts?: boolean;
};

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
    contents: (() => {
      const parsed = packageContentsSchema.safeParse(row.contents);

      return parsed.success ? parsed.data : { inclusions: [], exclusions: [] };
    })(),
  } satisfies CatalogPackage;
}
