import { currentCatalog, pinnedCatalog } from "../catalog/catalog-version.js";
import { loadPackageServices } from "../packages/load-package-services.js";
import type {
  InquiryCatalogItem,
  InquiryCatalogPreview,
} from "@event-management/contracts/inquiry-desk";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

type CatalogKind = InquiryCatalogItem["kind"];

export type CatalogDestination = { organizerSlug: string; listingSlug: string };

const listingSlugs = sql<CatalogDestination>`json_build_object(
  'organizerSlug', organizer.slug, 'listingSlug', listing.slug
)`;

const catalogTables = {
  package: "packages",
  service: "services",
  venue: "venues",
} as const;

function published(kind: CatalogKind, alias: string) {
  return sql<boolean>`
    ${sql.ref(alias + ".published_at")} is not null
    and ${sql.ref(alias + ".archived_at")} is null
    ${kind === "package" ? sql`and ${sql.ref(alias + ".package_type")} = 'catalog'` : sql``}
  `;
}

function selectCatalog(db: Kysely<DB>, organizerId: string, kind: CatalogKind) {
  return db
    .selectFrom(currentCatalog(catalogTables[kind], "listing"))
    .innerJoin(
      "organizers as organizer",
      "organizer.id",
      "listing.organizer_id",
    )
    .leftJoin("media_assets as thumbnail", (join) =>
      join
        .onRef("thumbnail.id", "=", "listing.thumbnail_media_id")
        .onRef("thumbnail.organizer_id", "=", "listing.organizer_id")
        .on("thumbnail.kind", "=", "image")
        .on("thumbnail.source", "=", "upload")
        .on("thumbnail.mime_type", "is not", null)
        .on("thumbnail.byte_size", ">", 0)
        .on("thumbnail.storage_key", "is not", null),
    )
    .select([
      "listing.id",
      "listing.name",
      "listing.description",
      "organizer.name as organizerName",
      "thumbnail.id as thumbnailId",
    ])
    .where("listing.organizer_id", "=", organizerId)
    .where("organizer.published_at", "is not", null)
    .where(published(kind, "listing"));
}

function catalogItem(
  row: Awaited<
    ReturnType<ReturnType<typeof selectCatalog>["executeTakeFirstOrThrow"]>
  >,
  kind: CatalogKind,
): InquiryCatalogItem {
  return {
    id: row.id,
    kind,
    name: row.name,
    organizerName: row.organizerName,
    photoUrl: row.thumbnailId ? `/v1/catalog-media/${row.thumbnailId}` : null,
    summary: row.description.trim() || null,
  };
}

export async function getInquiryCatalogPreview(
  db: Kysely<DB>,
  organizerId: string,
  packageVersionId: string | null,
  serviceVersionIds: string[],
): Promise<InquiryCatalogPreview> {
  const pkg = packageVersionId
    ? await db
        .selectFrom(pinnedCatalog("packages", "p"))
        .select("p.thumbnail_media_id")
        .where("p.version_id", "=", packageVersionId)
        .where("p.organizer_id", "=", organizerId)
        .where("p.archived_at", "is", null)
        .executeTakeFirst()
    : undefined;
  const packageServices = packageVersionId
    ? await loadPackageServices(db, [packageVersionId])
    : [];
  const standalone = serviceVersionIds.length
    ? await db
        .selectFrom(pinnedCatalog("services", "s"))
        .select(["s.id", "s.name", "s.thumbnail_media_id"])
        .where("s.version_id", "in", serviceVersionIds)
        .where("s.organizer_id", "=", organizerId)
        .execute()
    : [];

  const photo = (mediaId: string | null | undefined) =>
    mediaId ? `/v1/catalog-media/${mediaId}` : null;

  const includedServices = packageServices.filter(
    (row) => Number(row.add_price_minor) === 0,
  );

  const included = new Set(
    includedServices.map(({ service_id }) => service_id),
  );

  return {
    packagePhotoUrl: photo(pkg?.thumbnail_media_id),
    services: [
      ...includedServices.map((row) => ({
        id: row.service_id,
        name: row.name,
        photoUrl: photo(row.thumbnail_media_id),
        included: true,
      })),
      ...standalone
        .filter(({ id }) => !included.has(id))
        .map((row) => ({
          id: row.id,
          name: row.name,
          photoUrl: photo(row.thumbnail_media_id),
          included: false,
        })),
    ],
  };
}

export async function listInquiryCatalogData(
  db: Kysely<DB>,
  organizerId: string,
  kind: CatalogKind,
  search: string,
  limit: number,
  position?: { publishedAt: string; id: string },
) {
  const rows = await selectCatalog(db, organizerId, kind)
    .select(utcTimestampSql("listing.published_at").as("publishedAt"))
    .$if(Boolean(search), (query) =>
      query.where(
        sql<boolean>`strpos(lower(listing.name || ' ' || listing.description), lower(${search})) > 0`,
      ),
    )
    .$if(Boolean(position), (query) =>
      query.where(
        keysetPredicate(
          "listing.published_at",
          "listing.id",
          position!.publishedAt,
          position!.id,
          "<",
        ),
      ),
    )
    .orderBy("listing.published_at", "desc")
    .orderBy("listing.id", "desc")
    .limit(limit + 1)
    .execute();

  return rows.map((row) => ({
    item: catalogItem(row, kind),
    publishedAt: row.publishedAt,
  }));
}

export async function lockInquiryCatalogItemData(
  trx: Transaction<DB>,
  organizerId: string,
  { id, kind }: Pick<InquiryCatalogItem, "id" | "kind">,
) {
  const row = await selectCatalog(trx, organizerId, kind)
    .select(listingSlugs.as("destination"))
    .where("listing.id", "=", id)
    .forShare(["listing", "organizer"])
    .executeTakeFirst();

  return row
    ? { item: catalogItem(row, kind), destination: row.destination }
    : null;
}

// Recheck the saved ID against the current catalog of this conversation's business.
export function sharedCatalogDestinationSelection(alias = "m") {
  const snapshot = sql.ref(alias + ".shared_catalog");

  const destination = (kind: CatalogKind) => sql`
    (select ${listingSlugs} from ${currentCatalog(catalogTables[kind], "listing")}
      join conversations thread on thread.id = ${sql.ref(alias + ".conversation_id")}
      join organizers organizer on organizer.id = thread.organizer_id
      where listing.id = (${snapshot}->>'id')::uuid
        and listing.organizer_id = thread.organizer_id
        and organizer.published_at is not null
        and ${published(kind, "listing")})
  `;

  return sql<CatalogDestination | null>`case ${snapshot}->>'kind'
    when 'package' then ${destination("package")}
    when 'service' then ${destination("service")}
    when 'venue' then ${destination("venue")}
    else null end`.as("shared_catalog_destination");
}
