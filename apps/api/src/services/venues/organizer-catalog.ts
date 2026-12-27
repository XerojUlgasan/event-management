import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";
import {
  businessInformationSchema,
  legacyBusinessInformation,
} from "@event-management/contracts/business-information";
import { houseRulesSchema } from "@event-management/contracts/catalog-service-terms";
import { serviceCategorySchema } from "@event-management/contracts/catalog-service-terms";
import type { Selectable } from "kysely";
import {
  servicePricingTermsSchema,
  type ServicePricingTerms,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
import type {
  OrganizerCatalogCollection,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import type { DB } from "../../db/types.js";
import type { Database } from "../../data/catalog/catalog-types.js";
import { activeVenues } from "../../data/venues/venue-queries.js";
import { buildShowcaseDto } from "../showcase/showcase-dto.js";
import { findAssetsForRecordsData } from "../../data/showcase-records/find-assets-for-records.js";
import { findGalleryForRecordsData } from "../../data/showcase-records/find-gallery-for-records.js";
import {
  parseAddons,
  resolvePackageDetails,
} from "../packages/package-response.js";
import { pricedService } from "../../data/services/priced-service-filter.js";
import { findListingGalleryData } from "../../data/catalog-media/find-listing-gallery.js";
import { galleryDto } from "../../utils/catalog-gallery.js";

type ListingRow = Pick<
  Selectable<DB["venues"]>,
  | "id"
  | "slug"
  | "name"
  | "description"
  | "thumbnail_media_id"
  | "published_at"
  | "archived_at"
> &
  Partial<Pick<Selectable<DB["venues"]>, "location" | "max_guests">>;

export function catalogCard(row: ListingRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    imageUrl: row.thumbnail_media_id
      ? `/v1/catalog-media/${row.thumbnail_media_id}`
      : null,
    publishedAt: row.published_at?.toISOString() ?? null,
    archivedAt: row.archived_at?.toISOString() ?? null,
    location: row.location ?? null,
    maxGuests: row.max_guests ?? null,
  };
}

const cardColumns = [
  "id",
  "slug",
  "name",
  "description",
  "thumbnail_media_id",
  "published_at",
  "archived_at",
] as const;

const packagesQuery = (db: Database, organizerId: string) =>
  db
    .selectFrom("packages")
    .where("organizer_id", "=", organizerId)
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null);

const servicesQuery = (db: Database, organizerId: string) =>
  db
    .selectFrom("services")
    .where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null)
    .where(pricedService());

const showcasesQuery = (db: Database, organizerId: string) =>
  db.selectFrom("showcase_records").where("organizer_id", "=", organizerId);

const packageCard = (
  row: ListingRow &
    Pick<
      Selectable<DB["packages"]>,
      "price" | "contents" | "duration_minutes" | "addons" | "venue_id"
    >,
  includedServiceIds: string[],
  packageServices?: OrganizerCatalogItem["packageServices"],
): OrganizerCatalogItem => {
  return {
    ...catalogCard(row),
    collection: "packages",
    pricePesos: row.price,
    durationMinutes: row.duration_minutes,
    packageAddons: parseAddons(row.addons),
    packageVenueId: row.venue_id,
    includedServiceIds,
    packageServices,
  };
};

const servicePricingTerms = (
  row: Pick<
    Selectable<DB["services"]>,
    | "pricing_mode"
    | "base_price_minor"
    | "included_pax"
    | "included_minutes"
    | "extra_pax_rate_minor"
    | "extra_hour_rate_minor"
    | "maximum_pax"
    | "maximum_minutes"
    | "minimum_pax"
    | "rate_unit"
  >,
): ServicePricingTerms | undefined => {
  const minor = (value: string | null) =>
    value === null ? null : Number(value);

  const parsed = servicePricingTermsSchema.safeParse({
    pricingMode: row.pricing_mode,
    basePriceMinor: Number(row.base_price_minor),
    includedPax: row.included_pax,
    includedMinutes: row.included_minutes,
    extraPaxRateMinor: minor(row.extra_pax_rate_minor),
    extraHourRateMinor: minor(row.extra_hour_rate_minor),
    maximumPax: row.maximum_pax,
    maximumMinutes: row.maximum_minutes,
    minimumPax: row.minimum_pax,
    rateUnit: row.rate_unit,
  });

  return parsed.success ? parsed.data : undefined;
};

const serviceCard = (
  row: ListingRow &
    Pick<
      Selectable<DB["services"]>,
      | "pricing_mode"
      | "base_price_minor"
      | "included_pax"
      | "included_minutes"
      | "extra_pax_rate_minor"
      | "extra_hour_rate_minor"
      | "maximum_pax"
      | "maximum_minutes"
      | "minimum_pax"
      | "rate_unit"
    >,
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "services",
  pricePesos: null,
  pricingMode: row.pricing_mode,
  rateUnit: row.rate_unit as ServiceRateUnit | null,
  minimumPax: row.minimum_pax,
  maximumPax: row.maximum_pax,
  maximumMinutes: row.maximum_minutes,
  pricing: servicePricingTerms(row),
});

const venueCard = (
  row: ListingRow &
    Pick<
      Selectable<DB["venues"]>,
      "fixed_price_pesos" | "included_minutes" | "overtime_rate_minor"
    >,
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "venues",
  pricePesos: row.fixed_price_pesos,
  includedMinutes: row.included_minutes,
  overtimeRateMinor:
    row.overtime_rate_minor === null ? null : Number(row.overtime_rate_minor),
});

function showcaseCard(
  row: Selectable<DB["showcase_records"]>,
  coverUrl: string,
): OrganizerCatalogItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.title,
    description: row.description,
    imageUrl: coverUrl,
    publishedAt: row.published_at?.toISOString() ?? null,
    collection: "showcases",
    archivedAt: null,
    location: null,
    maxGuests: null,
    pricePesos: null,
  };
}

export async function findStorefrontOrganizer(db: Database, slug: string) {
  const row = await db
    .selectFrom("organizers as o")
    .leftJoin("business_information as b", (join) =>
      join.onRef("b.organizer_id", "=", "o.id").on("b.id", "=", 1),
    )
    .select(["o.id", "o.name", "o.slug", "b.information"])
    .where("o.slug", "=", slug)
    .where("o.published_at", "is not", null)
    .executeTakeFirst();

  if (!row) return;

  const { information, ...organizer } = row;
  const result = businessInformationSchema.safeParse(
    legacyBusinessInformation(information),
  );

  if (!result.success) return organizer;

  const { about, location } = result.data;

  return {
    ...organizer,
    profile: {
      tagline: about.tagline,
      introduction: about.introduction,
      description: about.description,
      location:
        [location.city, location.province].filter(Boolean).join(", ") ||
        location.address,
    },
  };
}

function packageServiceCards(
  rows: Awaited<ReturnType<typeof loadPackageServices>>,
): NonNullable<OrganizerCatalogItem["packageServices"]> {
  return rows.flatMap((row) => {
    const standalone = servicePricingTerms({
      ...row,
      included_pax: row.service_included_pax,
      included_minutes: row.service_included_minutes,
      extra_pax_rate_minor: row.service_extra_pax_rate_minor,
      extra_hour_rate_minor: row.service_extra_hour_rate_minor,
    });
    if (!standalone) return [];
    return [
      {
        serviceId: row.service_id,
        includedPax: row.included_pax,
        includedMinutes: row.included_minutes,
        allowExtraGuests: row.allow_extra_guests,
        extraPaxRateMinor:
          row.extra_pax_rate_minor === null
            ? null
            : Number(row.extra_pax_rate_minor),
        allowExtraHours: row.allow_extra_hours,
        extraHourRateMinor:
          row.extra_hour_rate_minor === null
            ? null
            : Number(row.extra_hour_rate_minor),
        sortOrder: row.sort_order,
        name: row.name,
        slug: row.slug,
        imageUrl: row.thumbnail_media_id
          ? `/v1/catalog-media/${row.thumbnail_media_id}`
          : null,
        standalone,
      },
    ];
  });
}

export async function listOrganizerCatalog(
  db: Database,
  organizerId: string,
  onlyPublished: boolean,
) {
  const [packages, services, venues, showcases] = await Promise.all([
    packagesQuery(db, organizerId)
      .select([
        ...cardColumns,
        "price",
        "max_guests",
        "contents",
        "duration_minutes",
        "addons",
        "venue_id",
      ])
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("name")
      .orderBy("id")
      .execute(),
    servicesQuery(db, organizerId)
      .select([
        ...cardColumns,
        "pricing_mode",
        "base_price_minor",
        "included_pax",
        "included_minutes",
        "extra_pax_rate_minor",
        "extra_hour_rate_minor",
        "maximum_pax",
        "maximum_minutes",
        "minimum_pax",
        "rate_unit",
      ])
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("name")
      .orderBy("id")
      .execute(),
    activeVenues(db, organizerId)
      .select([
        ...cardColumns,
        "location",
        "max_guests",
        "fixed_price_pesos",
        "included_minutes",
        "overtime_rate_minor",
      ])
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("name")
      .orderBy("id")
      .execute(),
    showcasesQuery(db, organizerId)
      .selectAll()
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("title")
      .orderBy("id")
      .execute(),
  ]);

  const packageServices = await loadPackageServices(
    db,
    packages.map(({ id }) => id),
  );
  const covers = await findAssetsForRecordsData(db, showcases);

  return [
    ...packages.map((row) =>
      packageCard(
        row,
        packageServices
          .filter((service) => service.package_id === row.id)
          .map((service) => service.service_id),
        packageServiceCards(
          packageServices.filter((service) => service.package_id === row.id),
        ),
      ),
    ),
    ...services.map(serviceCard),
    ...venues.map(venueCard),
    ...showcases.map((row) =>
      showcaseCard(
        row,
        buildShowcaseDto(row, covers.get(row.cover_media_id) ?? null, [])
          .coverUrl,
      ),
    ),
  ];
}

async function listingGallery(
  db: Database,
  organizerId: string,
  ids: string[],
) {
  if (!ids.length) return [];

  const assets = await findListingGalleryData(db, organizerId, ids);

  const mimeTypes = new Map(assets.map((asset) => [asset.id, asset.mime_type]));

  return galleryDto(ids).map((image) => ({
    ...image,
    kind: "image" as const,
    mimeType: mimeTypes.get(image.id) ?? "image/jpeg",
  }));
}

export async function getPublicCatalogListing(
  db: Database,
  organizerId: string,
  collection: OrganizerCatalogCollection,
  slug: string,
) {
  const detail = async (
    row: { gallery_media_ids: string[] },
    item: OrganizerCatalogItem,
    extra: Record<string, unknown> = {},
  ) => ({
    ...item,
    gallery: await listingGallery(db, organizerId, row.gallery_media_ids),
    ...extra,
  });

  const minor = (value: string | number | null) =>
    value === null ? null : Number(value);

  switch (collection) {
    case "packages": {
      const row = await packagesQuery(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      if (!row) return;

      const contents = packageContentsSchema.safeParse(row.contents);
      const resolved = await resolvePackageDetails(
        db,
        row,
        contents.success ? contents.data : undefined,
      );

      const serviceRows = await loadPackageServices(db, [row.id]);
      return detail(
        row,
        packageCard(
          row,
          serviceRows.map((service) => service.service_id),
          packageServiceCards(serviceRows),
        ),
        {
          packageDetails: {
            durationMinutes: row.duration_minutes,
            defaultDownPaymentMinor:
              row.default_down_payment_minor === null
                ? null
                : Number(row.default_down_payment_minor),
            venueIsOptional: row.venue_is_optional,
            addons: parseAddons(row.addons),
            ...resolved,
          },
        },
      );
    }
    case "services": {
      const row = await servicesQuery(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      if (!row) return;

      const category = serviceCategorySchema.safeParse(row.category);

      return detail(row, serviceCard(row), {
        serviceDetails: {
          category: category.success ? category.data : null,
          providerType: row.provider_type as "in_house" | "supplier",
          availableQuantity: row.available_quantity,
          availableUnit: row.available_unit,
          minimumLeadDays: row.minimum_lead_days,
          pricingMode: row.pricing_mode,
          basePriceMinor: Number(row.base_price_minor),
          includedPax: row.included_pax,
          includedMinutes: row.included_minutes,
          extraPaxRateMinor: minor(row.extra_pax_rate_minor),
          extraHourRateMinor: minor(row.extra_hour_rate_minor),
          maximumPax: row.maximum_pax,
          maximumMinutes: row.maximum_minutes,
          minimumPax: row.minimum_pax,
          rateUnit: row.rate_unit as ServiceRateUnit | null,
        },
      });
    }
    case "venues": {
      const row = await activeVenues(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      if (!row) return;

      const houseRules = houseRulesSchema.safeParse(row.house_rules);

      return detail(row, venueCard(row), {
        venueDetails: {
          includedMinutes: row.included_minutes,
          overtimeRateMinor: minor(row.overtime_rate_minor),
          setupMinutes: row.setup_minutes,
          cleanupMinutes: row.cleanup_minutes,
          houseRules: houseRules.success ? houseRules.data : [],
        },
      });
    }
    case "showcases": {
      const row = await showcasesQuery(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      if (!row) return;

      const [covers, galleries] = await Promise.all([
        findAssetsForRecordsData(db, [row]),
        findGalleryForRecordsData(db, [row.id]),
      ]);
      const showcase = buildShowcaseDto(
        row,
        covers.get(row.cover_media_id) ?? null,
        galleries.get(row.id) ?? [],
      );

      return {
        ...showcaseCard(row, showcase.coverUrl),
        gallery: showcase.media,
      };
    }
  }
}
