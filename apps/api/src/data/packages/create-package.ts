import { randomUUID } from "node:crypto";
import { centavosToPesos } from "@event-management/contracts/money";
import { sql, type Transaction } from "kysely";
import type { DB, JsonValue } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { insertPackageVersionServices } from "./replace-package-services.js";
import { insertPackageVenues, requestedVenueIds } from "./package-venues.js";
import { galleryIds } from "../../utils/catalog-gallery.js";

export const packageColumns = (content: Content, slug: string) => ({
  name: content.name.trim(),
  slug,
  ...(content.description !== undefined
    ? { description: content.description }
    : {}),
  max_guests: content.maxGuests,
  price: centavosToPesos(content.price.amountMinor),
  ...(content.thumbnailMediaId !== undefined
    ? { thumbnail_media_id: content.thumbnailMediaId ?? null }
    : {}),
  ...(content.galleryMediaIds !== undefined
    ? { gallery_media_ids: galleryIds(content.galleryMediaIds) }
    : {}),
  ...(content.addons !== undefined
    ? { addons: sql<JsonValue>`${JSON.stringify(content.addons)}::jsonb` }
    : {}),
  ...(content.eventType !== undefined
    ? { event_type: content.eventType ?? null }
    : {}),
  ...(content.durationMinutes !== undefined
    ? { duration_minutes: content.durationMinutes }
    : {}),
  ...(content.defaultDownPaymentMinor !== undefined
    ? { default_down_payment_minor: content.defaultDownPaymentMinor }
    : {}),
  ...(content.venueIds !== undefined
    ? { venue_id: content.venueIds[0] ?? null }
    : content.venueId !== undefined
      ? { venue_id: content.venueId }
      : {}),
  ...(content.venueIsOptional !== undefined
    ? { venue_is_optional: content.venueIsOptional }
    : {}),
  ...(content.contents !== undefined
    ? {
        contents: sql<JsonValue>`${JSON.stringify(content.contents)}::jsonb`,
      }
    : {}),
});

export async function currentVenueVersionId(
  db: Transaction<DB>,
  organizerId: string,
  venueId: string | null,
) {
  if (!venueId) return null;

  const venue = await db
    .selectFrom("venues")
    .select("current_version_id")
    .where("organizer_id", "=", organizerId)
    .where("id", "=", venueId)
    .forShare()
    .executeTakeFirstOrThrow();

  return venue.current_version_id;
}

export async function createPackageData(
  db: Transaction<DB>,
  content: Content,
  slug: string,
  now: Date,
  organizerId?: string,
  bookingId?: string,
) {
  const {
    thumbnail_media_id,
    gallery_media_ids,
    slug: listingSlug,
    ...details
  } = packageColumns(content, slug);
  const versionId = randomUUID();
  const row = await db
    .insertInto("packages")
    .values({
      slug: listingSlug,
      thumbnail_media_id,
      gallery_media_ids,
      ...(organizerId ? { organizer_id: organizerId } : {}),
      ...(bookingId
        ? { package_type: "custom", custom_for_booking_request_id: bookingId }
        : {}),
      current_version_id: versionId,
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const version = await db
    .insertInto("package_versions")
    .values({
      ...details,
      id: versionId,
      package_id: row.id,
      organizer_id: row.organizer_id,
      published_at: bookingId ? null : now,
      venue_version_id: await currentVenueVersionId(
        db,
        row.organizer_id,
        details.venue_id ?? null,
      ),
      version_no: 1,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  await insertPackageVenues(
    db,
    row.organizer_id,
    versionId,
    requestedVenueIds(content),
  );

  if (content.services?.length)
    await insertPackageVersionServices(
      db,
      row.organizer_id,
      row.id,
      versionId,
      content.services,
    );

  const { id: version_id, package_id: _packageId, ...fields } = version;

  return { ...fields, ...row, version_id };
}
