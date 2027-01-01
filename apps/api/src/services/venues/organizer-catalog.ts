import {
  showcaseLinksSchema,
  type ShowcaseLink,
} from "@event-management/contracts/showcase";
import { publishedActive } from "../../data/organizers/published-active.js";
import {
  currentCatalog,
  type CatalogItem,
} from "../../data/catalog/catalog-version.js";
import { packageServiceCard } from "../packages/package-service-card.js";
import { loadPackageVenues } from "../../data/packages/package-venues.js";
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
  CatalogItem<"venues">,
  | "id"
  | "slug"
  | "name"
  | "description"
  | "thumbnail_media_id"
  | "published_at"
  | "archived_at"
> &
  Partial<Pick<CatalogItem<"venues">, "location" | "max_guests">>;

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
    .selectFrom(currentCatalog("packages", "packages"))
    .where("organizer_id", "=", organizerId)
    .where("package_type", "=", "catalog")
    .where("archived_at", "is", null);

const servicesQuery = (db: Database, organizerId: string) =>
  db
    .selectFrom(currentCatalog("services", "services"))
    .where("organizer_id", "=", organizerId)
    .where("archived_at", "is", null)
    .where(pricedService());

const showcasesQuery = (db: Database, organizerId: string) =>
  db.selectFrom("showcase_records").where("organizer_id", "=", organizerId);

const packageCard = (
  row: ListingRow &
    Pick<
      CatalogItem<"packages">,
      | "event_type"
      | "price"
      | "contents"
      | "duration_minutes"
      | "addons"
      | "venue_id"
    >,
  includedServiceIds: string[],
  packageServices?: OrganizerCatalogItem["packageServices"],
  packageVenueIds: string[] = [],
): OrganizerCatalogItem => {
  const contents = packageContentsSchema.safeParse(row.contents);

  return {
    ...catalogCard(row),
    collection: "packages",
    eventType: row.event_type,
    contents: contents.success ? contents.data : undefined,
    pricePesos: row.price,
    durationMinutes: row.duration_minutes,
    packageAddons: parseAddons(row.addons),
    packageVenueId: packageVenueIds[0] ?? null,
    packageVenueIds,
    includedServiceIds,
    packageServices,
  };
};

const servicePricingTerms = (
  row: Pick<
    CatalogItem<"services">,
    | "pricing_mode"
    | "base_price_minor"
    | "included_pax"
    | "included_minutes"
    | "extra_pax_rate_minor"
    | "extra_hour_rate_minor"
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
    rateUnit: row.rate_unit,
  });

  return parsed.success ? parsed.data : undefined;
};

const serviceCard = (
  row: ListingRow &
    Pick<
      CatalogItem<"services">,
      | "event_type"
      | "addons"
      | "pricing_mode"
      | "base_price_minor"
      | "included_pax"
      | "included_minutes"
      | "extra_pax_rate_minor"
      | "extra_hour_rate_minor"
      | "rate_unit"
    >,
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "services",
  eventType: row.event_type,
  pricePesos: null,
  pricingMode: row.pricing_mode,
  rateUnit: row.rate_unit as ServiceRateUnit | null,
  pricing: servicePricingTerms(row),
  serviceAddons: parseAddons(row.addons),
});

const venueCard = (
  row: ListingRow &
    Pick<
      CatalogItem<"venues">,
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

export async function findStorefrontOrganizer(
  db: Database,
  slug: string,
  activeOnly = false,
) {
  const row = await db
    .selectFrom("organizers as o")
    .leftJoin("business_information as b", (join) =>
      join.onRef("b.organizer_id", "=", "o.id").on("b.id", "=", 1),
    )
    .select(["o.id", "o.name", "o.slug", "b.information"])
    .where("o.slug", "=", slug)
    .where("o.published_at", "is not", null)
    .$if(activeOnly, (query) => query.where(publishedActive("o")))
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
    const card = packageServiceCard(row);
    const parsed = servicePricingTermsSchema.safeParse(card.standalone);

    return parsed.success ? [{ ...card, standalone: parsed.data }] : [];
  });
}

/** Validate the exact same products visible in this organizer's public catalog. */
export async function validateShowcaseLinks(
  db: Database,
  organizerId: string | undefined,
  links: ShowcaseLink[] = [],
) {
  if (!links.length) return;

  const invalid = {
    status: 400 as const,
    message: "Choose only published listings from your own catalog.",
  };

  if (!organizerId) return invalid;

  const groups = [
    [
      "packages",
      (ids: string[]) =>
        packagesQuery(db, organizerId)
          .select("id")
          .where("published_at", "is not", null)
          .where("id", "in", ids)
          .execute(),
    ],
    [
      "services",
      (ids: string[]) =>
        servicesQuery(db, organizerId)
          .select("id")
          .where("published_at", "is not", null)
          .where("id", "in", ids)
          .execute(),
    ],
    [
      "venues",
      (ids: string[]) =>
        activeVenues(db, organizerId)
          .select("id")
          .where("published_at", "is not", null)
          .where("id", "in", ids)
          .execute(),
    ],
  ] as const;

  for (const [collection, query] of groups) {
    const ids = links
      .filter((link) => link.collection === collection)
      .map((link) => link.id);

    if (!ids.length) continue;

    const rows = await query(ids);

    if (rows.length !== ids.length) return invalid;
  }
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
        "event_type",
        "price",
        "max_guests",
        "contents",
        "version_id",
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
        "event_type",
        "pricing_mode",
        "base_price_minor",
        "included_pax",
        "included_minutes",
        "extra_pax_rate_minor",
        "extra_hour_rate_minor",
        "rate_unit",
        "addons",
        "version_id",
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

  const [packageServices, packageVenues] = await Promise.all([
    loadPackageServices(
      db,
      packages.map(({ version_id }) => version_id),
    ),
    loadPackageVenues(
      db,
      packages.map(({ version_id }) => version_id),
    ),
  ]);

  const [covers, galleries] = await Promise.all([
    findAssetsForRecordsData(db, showcases),
    findGalleryForRecordsData(
      db,
      showcases.map(({ id }) => id),
    ),
  ]);

  const products = [
    ...packages.map((row) =>
      packageCard(
        row,
        packageServices
          .filter(
            (service) =>
              service.package_id === row.id &&
              Number(service.add_price_minor) === 0,
          )
          .map((service) => service.service_id),
        packageServiceCards(
          packageServices.filter((service) => service.package_id === row.id),
        ),
        packageVenues
          .filter((venue) => venue.package_version_id === row.version_id)
          .map((venue) => venue.id),
      ),
    ),
    ...services.map((row) => ({
      ...serviceCard(row),
      // The package editor pins the latest version of a newly added service.
      ...(onlyPublished ? {} : { serviceVersionId: row.version_id }),
    })),
    ...venues.map(venueCard),
  ];

  const visible = new Set(
    products
      .filter((item) => item.publishedAt)
      .map((item) => item.collection + ":" + item.id),
  );

  return [
    ...products,
    ...showcases.map((row) => {
      const dto = buildShowcaseDto(
        row,
        covers.get(row.cover_media_id) ?? null,
        galleries.get(row.id) ?? [],
      );

      return {
        ...showcaseCard(row, dto.coverUrl),
        listingLinks: showcaseLinksSchema
          .parse(row.listing_links)
          .filter((link) => visible.has(link.collection + ":" + link.id)),
        showcasePhotos: dto.media
          .filter((asset) => asset.kind === "image")
          .map((asset) => asset.url),
      };
    }),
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

      const serviceRows = await loadPackageServices(db, [row.version_id]);

      return detail(
        row,
        packageCard(
          row,
          serviceRows
            .filter((service) => Number(service.add_price_minor) === 0)
            .map((service) => service.service_id),
          packageServiceCards(serviceRows),
          (await loadPackageVenues(db, [row.version_id])).map(
            (venue) => venue.id,
          ),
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
      const contents = packageContentsSchema.safeParse(row.contents);

      return detail(row, serviceCard(row), {
        serviceDetails: {
          category: category.success ? category.data : null,
          contents: contents.success ? contents.data : undefined,
          addons: parseAddons(row.addons),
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
          locationPin: row.location_pin,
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
