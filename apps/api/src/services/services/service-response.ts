import type { Kysely, Selectable, Transaction } from "kysely";
import type { DB, Services } from "../../db/types.js";
import type { EventType } from "@event-management/contracts/catalog-filters";
import { readCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";
import type { CatalogResponseOptions } from "../packages/package-response.js";
import {
  serviceCategorySchema,
  type ServiceCategory,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { galleryDto } from "../../utils/catalog-gallery.js";

type Database = Kysely<DB> | Transaction<DB>;

export async function serviceAdminDto(
  db: Database,
  s: Selectable<Services>,
  publicRead = false,
  resolvedSections?: Awaited<ReturnType<typeof readCatalogSectionsService>>,
  options?: CatalogResponseOptions,
) {
  const organizerId =
    options?.organizerId ?? (publicRead ? s.organizer_id : undefined);
  const sections =
    resolvedSections ??
    (await readCatalogSectionsService(
      db,
      {
        kind: "service",
        id: s.id,
      },
      organizerId,
      options?.includeDrafts ? { includeDrafts: true } : undefined,
    ));
  const thumbnailUrl = s.thumbnail_media_id
    ? `/v1/catalog-media/${s.thumbnail_media_id}`
    : null;

  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  const category = serviceCategorySchema.safeParse(s.category);

  return {
    id: s.id,
    slug: s.slug,
    name: s.name,
    hourlyRatePesos: s.hourly_rate_pesos,
    fixedPricePesos: s.fixed_price_pesos,
    includedHours: s.included_hours,
    category: (category.success
      ? category.data
      : null) as ServiceCategory | null,
    providerType: s.provider_type as "in_house" | "supplier",
    availableQuantity: s.available_quantity,
    availableUnit: s.available_unit,
    minimumLeadDays: s.minimum_lead_days,
    pricingMode: s.pricing_mode,
    basePriceMinor: Number(s.base_price_minor),
    includedPax: s.included_pax,
    includedMinutes: s.included_minutes,
    extraPaxRateMinor: minor(s.extra_pax_rate_minor),
    extraHourRateMinor: minor(s.extra_hour_rate_minor),
    maximumPax: s.maximum_pax,
    maximumMinutes: s.maximum_minutes,
    minimumPax: s.minimum_pax,
    rateUnit: s.rate_unit as ServiceRateUnit | null,
    gallery: galleryDto(s.gallery_media_ids),
    description: s.description,
    imageUrl: thumbnailUrl,
    sections,
    createdAt: s.created_at.toISOString(),
    updatedAt: s.updated_at.toISOString(),
    archivedAt: s.archived_at?.toISOString() ?? null,
    publishedAt: s.published_at.toISOString(),
    eventType: (s.event_type as EventType | null) ?? null,
  };
}

export const publicDto = (
  db: Database,
  s: Selectable<Services>,
  sections?: Awaited<ReturnType<typeof readCatalogSectionsService>>,
) => serviceAdminDto(db, s, true, sections);
