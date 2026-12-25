import { catalogSlug } from "@event-management/contracts/catalog-slug";
import { sql } from "kysely";
import { seedAssetUpload } from "./asset-upload.js";
import type { JsonValue } from "../types.js";
import { scenarioId, type SeedDb } from "./context.js";
import { buildCatalogCanvas, type CatalogCopy } from "./curated-catalog.js";

export const seedVenueListings = [
  {
    name: "Hiraya Garden Pavilion",
    description:
      "A fictional garden venue in Tagaytay, Cavite, with an open lawn for ceremonies and a tree-lined dining area. The sample photos are illustrative and do not depict this property.",
    location: "Tagaytay, Cavite",
    maxGuests: 120,
    fixedPricePesos: 35_000,
    intro:
      "Hiraya Garden Pavilion is a fictional Tagaytay setting for celebrations that begin outdoors and continue over dinner. The lawn and reception area are shown as separate views so guests can picture the flow between them. Photos are illustrative.",
    sections: [
      {
        title: "Lawn and reception flow",
        markdown:
          "### Ceremony lawn and dinner setting\n\nThe lawn offers an open-air ceremony backdrop, while the reception view suggests a long-table dinner among the trees. For an inquiry, share the preferred ceremony and meal times, estimated guest count, and whether the same layout should accommodate both parts of the event.\n\nAsk the venue team which covered area can serve as a weather fallback and how guests move between the lawn and dinner space.",
      },
      {
        title: "Planning the visit",
        markdown:
          "Share the date range and any access needs before arranging a site visit. Confirm the available setup window, guest drop-off point, and which areas are included in the event booking. The 120-person figure is a fictional demo capacity; confirm current limits with the venue before planning.",
      },
    ],
    images: [
      {
        file: "packages/garden-wedding-aisle.jpg",
        alt: "Outdoor ceremony chairs and floral arch beside a green garden",
      },
      {
        file: "packages/garden-wedding-dinner.jpg",
        alt: "Long reception table set on a grassy lawn beneath trees",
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
    intro:
      "Dapithapon Beach House is a fictional Batangas venue for smaller coastal gatherings. The sample views show an open beach ceremony setup and a table oriented toward the water at sunset. Photos are illustrative.",
    sections: [
      {
        title: "Shoreline events",
        markdown:
          "### Sunset dinner by the water\n\nThe beach setting suits a compact ceremony followed by an unhurried dinner. Share the event date, expected guest count, and preferred sunset schedule when asking about availability. Confirm the permitted setup area, access to the shore, and any local restrictions that affect event equipment.\n\nAsk about a nearby indoor alternative for rain or strong wind, step-free routes, and lighting between the dinner area and the exit after dark.",
      },
      {
        title: "Guest arrival",
        markdown:
          "For a visit or event inquiry, include the arrival window and transport needs so the venue can explain its drop-off and parking arrangements. Confirm which furniture and service areas are included and whether outside suppliers need advance approval. The 80-person figure is a fictional demo capacity; verify the current limit with the venue.",
      },
    ],
    images: [
      {
        file: "packages/seaside-sunset.jpg",
        alt: "Dinner table and empty chairs beside palm trees at sunset",
      },
      {
        file: "packages/seaside-dinner-detail.jpg",
        alt: "Beach ceremony table and white chairs arranged on the sand",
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
    intro:
      "Luntian Brick Hall is a fictional Quezon City venue for seated celebrations and family gatherings. Its sample views pair a long-table setup with a wider banquet-room arrangement. Photos are illustrative.",
    sections: [
      {
        title: "Room and table layouts",
        markdown:
          "### A warm indoor setting\n\nThe example layouts range from one long dining table to a room arranged with round guest tables. Share a draft seating plan and estimated guest count when asking which layout fits the occasion. Confirm whether tables and chairs can be moved, where a welcome area could sit, and how guests reach the dining room from the entrance.\n\nAsk about step-free access, restrooms, ventilation, and the room's sound or music rules before choosing a programme.",
      },
      {
        title: "Setup and access",
        markdown:
          "Provide the expected supplier arrival time and identify any larger items that need a clear delivery route. Confirm the setup and collection window, included furniture, and the person who can approve a room-layout change on the day. The 160-person figure is a fictional demo capacity; verify the current limit with the venue.",
      },
    ],
    images: [
      {
        file: "packages/civil-wedding-table.jpg",
        alt: "Long dining table set inside an arched brick-and-beam hall",
      },
      {
        file: "showcases/birthday-dining-room.jpg",
        alt: "Round banquet tables arranged in a warm brick event room",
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
  }: {
    organizerId: string;
    now: Date;
    venueIndex: number;
  },
) {
  const venue = seedVenueListings[venueIndex];
  const slug = catalogSlug(venue.name);
  const id = scenarioId(`venue:${organizerId}:${slug}`);

  const row = await db
    .insertInto("venues")
    .values({
      id,
      organizer_id: organizerId,
      name: venue.name,
      slug,
      description: venue.description,
      location: venue.location,
      max_guests: venue.maxGuests,
      fixed_price_pesos: venue.fixedPricePesos,
      included_minutes: 8 * 60,
      overtime_rate_minor: 250_000n,
      setup_minutes: 120,
      cleanup_minutes: 60,
      house_rules: sql<JsonValue>`${JSON.stringify(seedHouseRules)}::jsonb`,
      published_at: now,
      created_at: now,
      updated_at: now,
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();

  if (!row) {
    const stored = await db
      .selectFrom("venues")
      .selectAll()
      .where("id", "=", id)
      .where("organizer_id", "=", organizerId)
      .executeTakeFirst();

    if (stored) return stored;

    return db
      .selectFrom("venues")
      .selectAll()
      .where("organizer_id", "=", organizerId)
      .where("slug", "=", slug)
      .executeTakeFirstOrThrow();
  }

  const mediaIds: string[] = [];

  for (const image of venue.images) {
    const mediaId = scenarioId(
      `venue-photo:${organizerId}:${slug}:${image.file}`,
    );
    await seedAssetUpload(
      db,
      {
        file: image.file,
        id: mediaId,
        createdBy: null,
        organizerId,
      },
      { kind: "venue", id: row.id },
    );
    mediaIds.push(mediaId);
  }

  const canvas = buildCatalogCanvas(
    venue,
    mediaIds,
    (part) => scenarioId(`venue-canvas:${organizerId}:${slug}:${part}`),
    { index: venueIndex, title: "About this venue" },
  );

  await db
    .updateTable("venues")
    .set({
      canvas: sql`${JSON.stringify(canvas)}::jsonb`,
      thumbnail_media_id: mediaIds[0],
      gallery_media_ids: mediaIds.slice(0, 4),
    })
    .where("id", "=", row.id)
    .where("organizer_id", "=", organizerId)
    .execute();

  return db
    .selectFrom("venues")
    .selectAll()
    .where("id", "=", id)
    .where("organizer_id", "=", organizerId)
    .executeTakeFirstOrThrow();
}
