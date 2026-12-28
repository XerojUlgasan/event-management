import { sql, type Transaction } from "kysely";
import type { DB, JsonValue } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import type { CatalogItem } from "../catalog/catalog-version.js";
import { currentVenueVersionId, packageColumns } from "./create-package.js";
import { insertPackageVersionServices } from "./replace-package-services.js";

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
  const venueId =
    details.venue_id === undefined ? previous.venue_id : details.venue_id;
  const { id: _previousId, ...previousFields } = previous;
  const version = await db
    .insertInto("package_versions")
    .values({
      ...previousFields,
      addons: sql<JsonValue>`${JSON.stringify(previousFields.addons)}::jsonb`,
      contents: sql<JsonValue>`${JSON.stringify(previousFields.contents)}::jsonb`,
      ...details,
      venue_version_id: await currentVenueVersionId(
        db,
        current.organizer_id,
        venueId,
      ),
      version_no: previous.version_no + 1,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  const previousTerms =
    content.services ??
    (
      await db
        .selectFrom("package_version_services")
        .selectAll()
        .where("package_version_id", "=", previous.id)
        .execute()
    ).map((row) => ({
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
    }));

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
