import { sql, type Transaction } from "kysely";
import type { DB, JsonValue } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import type { CatalogItem } from "../catalog/catalog-version.js";
import {
  insertPackageVenues,
  packageVenueIds,
  requestedVenueIds,
} from "./package-venues.js";
import { currentVenueVersionId, packageColumns } from "./create-package.js";
import { insertPackageVersionServices } from "./replace-package-services.js";
import { loadPackageServices } from "./load-package-services.js";
import { packageServiceInput } from "../../services/packages/package-service-card.js";

export async function updatePackageData(
  db: Transaction<DB>,
  current: CatalogItem<"packages">,
  content: Content,
  slug: string,
  now: Date,
) {
  const previous = await db
    .selectFrom("package_versions")
    .selectAll()
    .where("id", "=", current.current_version_id)
    .executeTakeFirstOrThrow();
  const {
    thumbnail_media_id,
    gallery_media_ids,
    slug: listingSlug,
    ...details
  } = packageColumns(content, slug);
  const oldIds = await packageVenueIds(db, previous.id);
  const ids = requestedVenueIds(content, oldIds);
  const venueId = ids[0] ?? null;
  const preservePins =
    content.venueIds === undefined && content.venueId === undefined;
  const { id: _previousId, ...previousFields } = previous;
  const version = await db
    .insertInto("package_versions")
    .values({
      ...previousFields,
      addons: sql<JsonValue>`${JSON.stringify(previousFields.addons)}::jsonb`,
      contents: sql<JsonValue>`${JSON.stringify(previousFields.contents)}::jsonb`,
      ...details,
      venue_id: venueId,
      venue_version_id: preservePins
        ? previous.venue_version_id
        : await currentVenueVersionId(db, current.organizer_id, venueId),
      version_no: previous.version_no + 1,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  await insertPackageVenues(
    db,
    current.organizer_id,
    version.id,
    ids,
    previous.id,
    preservePins,
  );

  // Omitted services keep their pins and own settings.
  const previousTerms =
    content.services ??
    (await loadPackageServices(db, [previous.id])).map(packageServiceInput);

  await insertPackageVersionServices(
    db,
    current.organizer_id,
    current.id,
    version.id,
    previousTerms,
  );
  const row = await db
    .updateTable("packages")
    .set({
      slug: listingSlug,
      thumbnail_media_id,
      gallery_media_ids,
      current_version_id: version.id,
      updated_at: now,
    })
    .where("id", "=", current.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  const { id: version_id, package_id: _packageId, ...fields } = version;

  return { ...fields, ...row, version_id };
}
