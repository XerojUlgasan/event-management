import { currentCatalog } from "../../data/catalog/catalog-version.js";
import { catalogSlug } from "@event-management/contracts/catalog-slug";
import { sql } from "kysely";
import { seedAssetUpload } from "./asset-upload.js";
import type { JsonValue } from "../types.js";
import { scenarioId, type SeedDb } from "./context.js";
import type { CatalogCopy } from "./curated-catalog.js";

export const seedVenueListings = [
  {
    name: "Hiraya Garden Pavilion",
    description:
      "A fictional garden venue in Tagaytay, Cavite, with an open lawn for ceremonies and a tree-lined dining area. The sample photos are illustrative and do not depict this property.",
    location: "Tagaytay, Cavite",
    maxGuests: 120,
    fixedPricePesos: 35_000,
    images: [
      {
        file: "packages/garden-wedding-aisle.jpg",
      },
      {
        file: "packages/garden-wedding-dinner.jpg",
      },
    ],
  },
  {
    name: "Dapithapon Beach House",
    description:
      "A fictional beachfront event house in San Juan, Batangas, with a sunset-facing dinner area and a small ceremony setting by the shore. The sample photos are illustrative and do not depict this property.",
    location: "San Juan, Batangas",
    maxGuests: 80,
    fixedPricePesos: 25_000,
    images: [
      {
        file: "packages/seaside-sunset.jpg",
      },
      {
        file: "packages/seaside-dinner-detail.jpg",
      },
    ],
  },
  {
    name: "Luntian Brick Hall",
    description:
      "A fictional indoor function venue in Quezon City, Metro Manila, with a warm brick dining room and flexible table arrangements. The sample photos are illustrative and do not depict this property.",
    location: "Quezon City, Metro Manila",
    maxGuests: 160,
    fixedPricePesos: 30_000,
    images: [
      {
        file: "packages/civil-wedding-table.jpg",
      },
      {
        file: "showcases/birthday-dining-room.jpg",
      },
    ],
  },
] satisfies readonly (CatalogCopy & {
  location: string;
  maxGuests: number;
  fixedPricePesos: number;
})[];

const seedHouseRules = [
  {
    title: "Music and noise",
    rule: "Keep amplified music at a conversational level after 10 PM.",
  },
  {
    title: "Decorations",
    rule: "Use freestanding or removable decorations. No nails or open flames.",
  },
  {
    title: "Suppliers",
    rule: "Share supplier names and arrival times a week before the event.",
  },
];

export async function seedVenue(
  db: SeedDb,
  {
    organizerId,
    now,
    venueIndex,
    listing,
    calendarOnly,
    revised = false,
  }: {
    organizerId: string;
    now: Date;
    venueIndex: number;
    listing?: (typeof seedVenueListings)[number];
    revised?: boolean;
    calendarOnly?: boolean;
  },
) {
  const venue = listing ?? seedVenueListings[venueIndex];
  const slug = catalogSlug(venue.name);
  const id = scenarioId(`venue:${organizerId}:${slug}`);

  const version = revised ? 2 : 1;
  const versionId = scenarioId(`catalog:v${version}:${id}`);

  const row = await db
    .insertInto("venues")
    .values({
      id,
      organizer_id: organizerId,
      slug,
      current_version_id: versionId,
      created_at: now,
      updated_at: now,
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();

  if (!row) {
    const stored = await db
      .selectFrom(currentCatalog("venues", "venues"))
      .selectAll()
      .where("id", "=", id)
      .where("organizer_id", "=", organizerId)
      .executeTakeFirst();

    if (stored) return stored;

    return db
      .selectFrom(currentCatalog("venues", "venues"))
      .selectAll()
      .where("organizer_id", "=", organizerId)
      .where("slug", "=", slug)
      .executeTakeFirstOrThrow();
  }

  for (let v = 1; v <= version; v++)
    await db
      .insertInto("venue_versions")
      .values({
        id: scenarioId(`catalog:v${v}:${id}`),
        organizer_id: organizerId,
        venue_id: id,
        version_no: v,
        created_at: now,
        name: venue.name,
        description: venue.description,
        location: venue.location,
        max_guests: venue.maxGuests,
        fixed_price_pesos: venue.fixedPricePesos - (version - v) * 1500,
        included_minutes: 8 * 60,
        overtime_rate_minor: 250_000n,
        setup_minutes: 120,
        cleanup_minutes: 60,
        house_rules: sql<JsonValue>`${JSON.stringify(seedHouseRules)}::jsonb`,
        published_at: new Date(now.getTime() + (v - 1) * 3600000),
      })
      .execute();

  const mediaIds: string[] = [];

  for (const image of venue.images) {
    const mediaId = scenarioId(
      `venue-photo:${organizerId}:${slug}:${image.file}`,
    );
    await seedAssetUpload(
      db,
      {
        file: image.file,
        createdAt: now,
        calendarOnly,
        id: mediaId,
        createdBy: null,
        organizerId,
      },
      { kind: "venue", id: row.id },
    );
    mediaIds.push(mediaId);
  }

  await db
    .updateTable("venues")
    .set({
      thumbnail_media_id: mediaIds[0],
      gallery_media_ids: mediaIds.slice(0, 4),
    })
    .where("id", "=", row.id)
    .where("organizer_id", "=", organizerId)
    .execute();

  return db
    .selectFrom(currentCatalog("venues", "venues"))
    .selectAll()
    .where("id", "=", id)
    .where("organizer_id", "=", organizerId)
    .executeTakeFirstOrThrow();
}
