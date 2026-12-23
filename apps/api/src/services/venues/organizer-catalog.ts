import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import {
  businessInformationSchema,
  legacyBusinessInformation,
} from "@event-management/contracts/business-information";
import type { Selectable } from "kysely";
import {
  servicePricingTermsSchema,
  type ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";
import type {
  OrganizerCatalogCollection,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import type { DB } from "../../db/types.js";
import type { Database } from "../../data/catalog-canvas/catalog-canvas-types.js";
import { activeVenues } from "../../data/venues/venue-queries.js";
import { buildShowcaseDto } from "../showcase/showcase-dto.js";
import { findAssetsForRecordsData } from "../../data/showcase-records/find-assets-for-records.js";
import { findGalleryForRecordsData } from "../../data/showcase-records/find-gallery-for-records.js";
import { resolveCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";

type CanvasListing = Pick<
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

export function catalogCard(row: CanvasListing) {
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
    .where("pricing_mode", "!=", "rate");

const showcasesQuery = (db: Database, organizerId: string) =>
  db.selectFrom("showcase_records").where("organizer_id", "=", organizerId);

const noPrices = {
  pricePesos: null,
  hourlyRatePesos: null,
  includedHours: null,
};

const packageCard = (
  row: CanvasListing & { price: number; canvas: unknown },
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "packages",
  ...noPrices,
  pricePesos: row.price,
  includedServiceIds: [
    ...canvasServiceIds(storedSectionsSchema.safeParse(row.canvas).data ?? []),
  ],
});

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
  >,
): ServicePricingTerms | undefined => {
  if (row.pricing_mode === "rate") return undefined;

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
  });

  return parsed.success ? parsed.data : undefined;
};

const serviceCard = (
  row: CanvasListing &
    Pick<
      Selectable<DB["services"]>,
      | "fixed_price_pesos"
      | "hourly_rate_pesos"
      | "included_hours"
      | "pricing_mode"
      | "base_price_minor"
      | "included_pax"
      | "included_minutes"
      | "extra_pax_rate_minor"
      | "extra_hour_rate_minor"
      | "maximum_pax"
      | "maximum_minutes"
    >,
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "services",
  pricePesos: row.fixed_price_pesos,
  hourlyRatePesos: row.hourly_rate_pesos,
  includedHours: row.included_hours,
  pricing: servicePricingTerms(row),
});

const venueCard = (
  row: CanvasListing & Pick<Selectable<DB["venues"]>, "fixed_price_pesos">,
): OrganizerCatalogItem => ({
  ...catalogCard(row),
  collection: "venues",
  ...noPrices,
  pricePesos: row.fixed_price_pesos,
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
    ...noPrices,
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

export async function listOrganizerCatalog(
  db: Database,
  organizerId: string,
  onlyPublished: boolean,
) {
  const [packages, services, venues, showcases] = await Promise.all([
    packagesQuery(db, organizerId)
      .select([...cardColumns, "price", "max_guests", "canvas"])
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("name")
      .orderBy("id")
      .execute(),
    servicesQuery(db, organizerId)
      .select([
        ...cardColumns,
        "fixed_price_pesos",
        "hourly_rate_pesos",
        "included_hours",
        "pricing_mode",
        "base_price_minor",
        "included_pax",
        "included_minutes",
        "extra_pax_rate_minor",
        "extra_hour_rate_minor",
        "maximum_pax",
        "maximum_minutes",
      ])
      .$if(onlyPublished, (query) =>
        query.where("published_at", "is not", null),
      )
      .orderBy("name")
      .orderBy("id")
      .execute(),
    activeVenues(db, organizerId)
      .select([...cardColumns, "location", "max_guests", "fixed_price_pesos"])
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

  const covers = await findAssetsForRecordsData(db, showcases);

  return [
    ...packages.map(packageCard),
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

export async function getPublicCatalogListing(
  db: Database,
  organizerId: string,
  collection: OrganizerCatalogCollection,
  slug: string,
) {
  const detail = async (
    row: { canvas: unknown },
    item: OrganizerCatalogItem,
  ) => ({
    ...item,
    sections: await resolveCatalogSectionsService(db, row.canvas, organizerId),
    gallery: [],
  });

  switch (collection) {
    case "packages": {
      const row = await packagesQuery(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      return row && detail(row, packageCard(row));
    }
    case "services": {
      const row = await servicesQuery(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      return row && detail(row, serviceCard(row));
    }
    case "venues": {
      const row = await activeVenues(db, organizerId)
        .selectAll()
        .where("slug", "=", slug)
        .where("published_at", "is not", null)
        .executeTakeFirst();

      return row && detail(row, venueCard(row));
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
        sections: [],
        gallery: showcase.media,
      };
    }
  }
}
