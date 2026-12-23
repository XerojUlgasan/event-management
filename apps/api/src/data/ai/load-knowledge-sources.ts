import {
  sectionsSchema,
  storedSectionsSchema,
} from "@event-management/contracts/catalog-canvas";
import { packageContentsSchema } from "@event-management/contracts/catalog-service-terms";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

type Owner = { kind: "package" | "service"; id: string };

export type CatalogKnowledgeCandidates = {
  kind: Owner["kind"];
  ids: string[];
};

export async function loadKnowledgeSourcesData(
  db: Database,
  owner?: Owner,
  candidates?: CatalogKnowledgeCandidates,
) {
  const [packages, services] = await Promise.all([
    owner?.kind === "service" || candidates?.kind === "service"
      ? Promise.resolve([])
      : db
          .selectFrom("packages")
          .selectAll()
          .where("package_type", "=", "catalog")
          .where("archived_at", "is", null)
          .$if(!!owner, (q) => q.where("id", "=", owner!.id))
          .$if(!!candidates, (q) => q.where("id", "in", candidates!.ids))
          .execute(),
    owner?.kind === "package" || candidates?.kind === "package"
      ? Promise.resolve([])
      : db
          .selectFrom("services")
          .selectAll()
          .where("archived_at", "is", null)
          .where("pricing_mode", "!=", "rate")
          .$if(!!owner, (q) => q.where("id", "=", owner!.id))
          .$if(!!candidates, (q) => q.where("id", "in", candidates!.ids))
          .execute(),
  ]);

  const packageIds = packages.map((p) => p.id);

  const serviceIds = services.map((s) => s.id);

  const contentServiceIds = new Set<string>();
  const venueIds = new Set<string>();

  for (const record of packages) {
    const contents = packageContentsSchema.safeParse(record.contents);

    if (contents.success)
      for (const inclusion of contents.data.inclusions)
        if (inclusion.type === "service")
          contentServiceIds.add(inclusion.service_id.toLowerCase());

    if (record.venue_id) venueIds.add(record.venue_id);
  }

  const [contentServices, venues] = await Promise.all([
    contentServiceIds.size
      ? db
          .selectFrom("services")
          .select(["id", "name"])
          .where("id", "in", [...contentServiceIds])
          .execute()
      : Promise.resolve([]),
    venueIds.size
      ? db
          .selectFrom("venues")
          .select(["id", "name"])
          .where("id", "in", [...venueIds])
          .execute()
      : Promise.resolve([]),
  ]);

  const serviceNames = new Map(
    contentServices.map((row) => [row.id.toLowerCase(), row.name]),
  );

  const venueNames = new Map(venues.map((row) => [row.id, row.name]));

  const rows =
    packageIds.length || serviceIds.length
      ? await db
          .selectFrom("catalog_knowledge")
          .select([
            "package_id",
            "service_id",
            "chunk_key",
            "content_markdown",
            "content_hash",
            "media_id",
            "embedding_model",
            "embedded_at",
            sql<boolean>`embedding IS NOT NULL`.as("has_embedding"),
          ])
          .where((eb) =>
            eb.or([
              ...(packageIds.length
                ? [eb("package_id", "in", packageIds)]
                : []),
              ...(serviceIds.length
                ? [eb("service_id", "in", serviceIds)]
                : []),
            ]),
          )
          .execute()
      : [];

  const mediaIds = [
    ...new Set(
      [...packages, ...services].flatMap((record) =>
        storedSectionsSchema
          .parse(record.canvas)
          .flatMap((section) =>
            section.widgets.flatMap((widget) =>
              widget.mediaId ? [widget.mediaId] : [],
            ),
          ),
      ),
    ),
  ];

  const assets = mediaIds.length
    ? await db
        .selectFrom("media_assets")
        .selectAll()
        .where("id", "in", mediaIds)
        .execute()
    : [];

  const assetMap = new Map(assets.map((asset) => [asset.id, asset]));

  const rowsByOwner = new Map<string, typeof rows>();

  for (const row of rows) {
    const ownerKey = row.package_id
      ? `package:${row.package_id}`
      : `service:${row.service_id}`;
    const list = rowsByOwner.get(ownerKey) ?? [];
    list.push(row);
    rowsByOwner.set(ownerKey, list);
  }

  function sections(canvas: unknown) {
    return sectionsSchema.parse(
      storedSectionsSchema.parse(canvas).map((section) => ({
        ...section,
        widgets: section.widgets.map(({ mediaId, ...widget }) => {
          const media = mediaId ? assetMap.get(mediaId) : undefined;

          return {
            ...widget,
            media: media
              ? {
                  id: media.id,
                  kind: media.kind,
                  source: media.source,
                  url:
                    media.source === "upload"
                      ? `/v1/catalog-media/${media.id}`
                      : media.url,
                  ...(media.mime_type ? { mimeType: media.mime_type } : {}),
                }
              : null,
          };
        }),
      })),
    );
  }

  return {
    packages,
    services,
    assetMap,
    rowsByOwner,
    sections,
    serviceNames,
    venueNames,
  };
}
