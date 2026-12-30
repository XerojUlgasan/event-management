import type { CatalogItem } from "../../data/catalog/catalog-version.js";
import type { Selectable } from "kysely";
import type { Services } from "../../db/types.js";
import type { EventType } from "@event-management/contracts/catalog-filters";
import {
  serviceCategorySchema,
  packageContentsSchema,
  packageAddonsSchema,
  type ServiceCategory,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import { galleryDto } from "../../utils/catalog-gallery.js";

export function serviceDto(
  s: CatalogItem<"services">,
  /** Organizer and admin responses name the version a package would pin. */
  options: { versioned?: boolean } = {},
) {
  const thumbnailUrl = s.thumbnail_media_id
    ? `/v1/catalog-media/${s.thumbnail_media_id}`
    : null;

  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  const category = serviceCategorySchema.safeParse(s.category);
  const contents = packageContentsSchema.safeParse(s.contents);
  const addons = packageAddonsSchema.safeParse(s.addons);

  return {
    id: s.id,
    ...(options.versioned ? { serviceVersionId: s.version_id } : {}),
    slug: s.slug,
    name: s.name,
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
    rateUnit: s.rate_unit as ServiceRateUnit | null,
    gallery: galleryDto(s.gallery_media_ids),
    contents: contents.success ? contents.data : undefined,
    addons: addons.success ? addons.data : [],
    description: s.description,
    imageUrl: thumbnailUrl,
    createdAt: s.created_at.toISOString(),
    updatedAt: s.updated_at.toISOString(),
    archivedAt: s.archived_at?.toISOString() ?? null,
    publishedAt: s.published_at.toISOString(),
    eventType: (s.event_type as EventType | null) ?? null,
  };
}
