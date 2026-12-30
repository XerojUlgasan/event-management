import { z } from "zod";
import {
  MAX_SHOWCASE_TITLE_LENGTH,
  MAX_SHOWCASE_DESCRIPTION_LENGTH,
  MAX_SHOWCASE_GALLERY,
} from "./limits/showcase.js";

// ── Shared field schemas ───────────────────────────────────────────────────

const title = z.string().trim().min(1).max(MAX_SHOWCASE_TITLE_LENGTH);

const description = z
  .string()
  .trim()
  .min(1)
  .max(MAX_SHOWCASE_DESCRIPTION_LENGTH);

const mediaId = z.guid().toLowerCase();

const mediaIds = z
  .array(mediaId)
  .max(MAX_SHOWCASE_GALLERY)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Choose each gallery asset only once.",
  });

export const showcaseLinksSchema = z
  .array(
    z
      .object({
        collection: z.enum(["packages", "services", "venues"]),
        id: z.guid().toLowerCase(),
      })
      .strict(),
  )
  .refine(
    (links) =>
      new Set(links.map(({ collection, id }) => collection + ":" + id)).size ===
      links.length,
    {
      message: "Choose each listing only once.",
    },
  );

export type ShowcaseLink = z.infer<typeof showcaseLinksSchema>[number];

// ── Request schemas (used by both API validation and web forms) ────────────

/** Create — always produces a draft (no published flag on creation). */
export const createShowcaseRecordSchema = z
  .object({
    title,
    description,
    coverMediaId: mediaId,
    mediaIds,
    listingLinks: showcaseLinksSchema.optional(),
  })
  .strict();

/** Update — same content fields plus optimistic-concurrency timestamp. */
export const updateShowcaseRecordSchema = z
  .object({
    title,
    description,
    coverMediaId: mediaId,
    mediaIds,
    listingLinks: showcaseLinksSchema.optional(),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

// ── Response types (web imports these as TypeScript types) ─────────────────

export type ShowcaseMediaItem = {
  id: string;
  kind: "image" | "video";
  mimeType: string;
  /** API-proxied URL: /v1/showcase-media/{id} */
  url: string;
};

/** Returned by both the public list/detail and admin endpoints.
 *  Admin-only reads simply include records with publishedAt = null. */
export type ShowcaseRecord = {
  id: string;
  slug: string;
  title: string;
  description: string;
  /** Media asset ID for the cover image. */
  coverMediaId: string;
  /** URL for the required cover image: /v1/showcase-media/{id} */
  coverUrl: string;
  /** MIME type of the cover asset, e.g. "image/jpeg", "image/png", "image/webp". */
  coverMimeType: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  media: ShowcaseMediaItem[];
  listingLinks?: ShowcaseLink[];
};

export type CreateShowcaseRecord = z.infer<typeof createShowcaseRecordSchema>;

export type UpdateShowcaseRecord = z.infer<typeof updateShowcaseRecordSchema>;
