import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";
import type {
  InquiryCatalogItem,
  InquiryCatalogPreview,
} from "@event-management/contracts/inquiry-desk";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { publiclyVisibleOrganizer } from "../organizer-subscriptions/subscription-expiry.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

type CatalogKind = InquiryCatalogItem["kind"];

export type CatalogDestination = { organizerSlug: string; listingSlug: string };

const listingSlugs = sql<CatalogDestination>`json_build_object(
  'organizerSlug', organizer.slug, 'listingSlug', listing.slug
)`;

type ListingColumns = Pick<
  DB["packages"],
  | "id"
  | "organizer_id"
  | "thumbnail_media_id"
  | "name"
  | "description"
  | "published_at"
  | "archived_at"
>;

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
    .selectFrom(
      sql<ListingColumns>`${sql.table(catalogTables[kind])}`.as("listing"),
    )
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
  packageId: string | null,
  serviceIds: string[],
): Promise<InquiryCatalogPreview> {
  const pkg = packageId
    ? await selectCatalog(db, organizerId, "package")
        .select(sql<unknown>`listing.contents`.as("contents"))
        .where("listing.id", "=", packageId)
        .executeTakeFirst()
    : null;
  const contents = packageContentsSchema.safeParse(pkg?.contents);

  const included = new Set(
    (contents.success ? contents.data.inclusions : []).flatMap((item) =>
      item.type === "service" ? [item.service_id.toLowerCase()] : [],
    ),
  );

  const ids = [...new Set([...included, ...serviceIds])];
  const rows = ids.length
    ? await selectCatalog(db, organizerId, "service")
        .where("listing.id", "in", ids)
        .execute()
    : [];

  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    packagePhotoUrl: pkg ? catalogItem(pkg, "package").photoUrl : null,
    services: ids.flatMap((id) => {
      const row = byId.get(id);

      if (!row) return [];

      const { name, photoUrl } = catalogItem(row, "service");

      return [{ id, name, photoUrl, included: included.has(id) }];
    }),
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
    .where(publiclyVisibleOrganizer("organizer"))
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
    (select ${listingSlugs} from ${sql.table(catalogTables[kind])} listing
      join conversations thread on thread.id = ${sql.ref(alias + ".conversation_id")}
      join organizers organizer on organizer.id = thread.organizer_id
      where listing.id = (${snapshot}->>'id')::uuid
        and listing.organizer_id = thread.organizer_id
        and ${publiclyVisibleOrganizer("organizer")}
        and ${published(kind, "listing")})
  `;

  return sql<CatalogDestination | null>`case ${snapshot}->>'kind'
    when 'package' then ${destination("package")}
    when 'service' then ${destination("service")}
    when 'venue' then ${destination("venue")}
    else null end`.as("shared_catalog_destination");
}
