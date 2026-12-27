import { centavosToPesos } from "@event-management/contracts/money";
import { sql, type Transaction } from "kysely";
import type { DB, JsonValue } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { replacePackageServices } from "./replace-package-services.js";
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
  ...(content.venueId !== undefined ? { venue_id: content.venueId } : {}),
  ...(content.venueIsOptional !== undefined
    ? { venue_is_optional: content.venueIsOptional }
    : {}),
  ...(content.contents !== undefined
    ? {
        contents: sql<JsonValue>`${JSON.stringify(content.contents)}::jsonb`,
      }
    : {}),
});

export async function createPackageData(
  db: Transaction<DB>,
  content: Content,
  slug: string,
  now: Date,
  organizerId?: string,
) {
  const row = await db
    .insertInto("packages")
    .values({
      ...packageColumns(content, slug),
      ...(organizerId ? { organizer_id: organizerId } : {}),
      created_at: now,
      updated_at: now,
      published_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  if (content.services)
    await replacePackageServices(
      db,
      row.organizer_id,
      row.id,
      content.services,
    );
  return row;
}
