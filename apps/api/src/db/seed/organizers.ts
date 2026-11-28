import { catalogSlug } from "@event-management/contracts/catalog-slug";
import { insertIfNew, scenarioId, seedClock, type SeedDb } from "./context.js";

const organizers = [
  {
    slug: "amac",
    name: "Styled by AMAC",
    image: "/images/catalog-greenery.jpg",
    packageDescription:
      "An intimate celebration with garden florals, layered linens, and a reception dressed in soft olive and ivory.",
    serviceName: "Botanical Table Styling",
    serviceDescription:
      "Seasonal greens and textured place settings designed around your venue and guest count.",
    price: 54000,
    showcase: {
      title: "An Olive and Ivory Garden Reception",
      description:
        "An illustrative garden reception with leafy arrangements, ivory linens, and a dessert course finished with fresh berries.",
      photos: [
        "/images/catalog-greenery.jpg",
        "/images/wedding.jpg",
        "/images/dessert.jpg",
      ],
    },
  },
  {
    slug: "luna",
    name: "Luna Events Studio",
    image: "/images/catalog-coastal.jpg",
    packageDescription:
      "A candlelit coastal reception with soft draping, a blue-grey palette, and room for dinner and dancing.",
    serviceName: "Candlelight Reception Styling",
    serviceDescription:
      "Layered lighting and understated table details for an evening by the water.",
    price: 68000,
    showcase: {
      title: "From Seaside Vows to Candlelight",
      description:
        "An illustrative coastal wedding that moves from an open-air ceremony to a candlelit dinner with polished glassware and warm florals.",
      photos: [
        "/images/catalog-coastal.jpg",
        "/images/hero.jpg",
        "/images/dinner.jpg",
      ],
    },
  },
] as const;

async function seedShowcase(
  trx: SeedDb,
  organizer: (typeof organizers)[number],
  organizerId: string,
  adminId: string | null,
) {
  const { title, description, photos } = organizer.showcase;
  const id = scenarioId(`gather:showcase:${organizer.slug}`);
  const slug = catalogSlug(title);

  const existing = await trx
    .selectFrom("showcase_records")
    .select("id")
    .where("organizer_id", "=", organizerId)
    .where((eb) => eb.or([eb("id", "=", id), eb("slug", "=", slug)]))
    .executeTakeFirst();

  if (existing) return;

  const [cover, ...gallery] = photos;

  const media = (key: string, url: string) => ({
    id: scenarioId(`gather:showcase-media:${organizer.slug}:${key}`),
    organizer_id: organizerId,
    created_by: adminId,
    kind: "image",
    source: "sample",
    mime_type: "image/jpeg",
    url,
  });

  const coverAsset = media("cover", cover);

  await insertIfNew(trx, "media_assets", coverAsset);

  const added = await trx
    .insertInto("showcase_records")
    .values({
      id,
      slug,
      title,
      description,
      organizer_id: organizerId,
      created_by: adminId,
      cover_media_id: coverAsset.id,
      published_at: seedClock(),
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();

  if (added)
    await trx
      .insertInto("media_assets")
      .values(
        gallery.map((url, position) => ({
          ...media(`gallery:${position}`, url),
          showcase_record_id: id,
          gallery_position: position,
        })),
      )
      .execute();
}

export async function seedOrganizers(trx: SeedDb, passwordHash: string) {
  await trx
    .insertInto("users")
    .values({
      id: scenarioId("gather:shared-customer"),
      email: "customer@gather.test",
      display_name: "Jamie Reyes",
      role: "customer",
      password_hash: passwordHash,
    })
    .onConflict((conflict) => conflict.doNothing())
    .execute();

  for (const organizer of organizers) {
    const organizerId = scenarioId(`gather:organizer:${organizer.slug}`);
    const adminId = scenarioId(`gather:admin:${organizer.slug}`);
    const mediaId = scenarioId(`gather:media:${organizer.slug}`);

    await trx
      .insertInto("organizers")
      .values({ id: organizerId, slug: organizer.slug, name: organizer.name })
      .onConflict((conflict) => conflict.doNothing())
      .execute();

    const seededOrganizer = await trx
      .selectFrom("organizers")
      .select("id")
      .where("id", "=", organizerId)
      .where("slug", "=", organizer.slug)
      .executeTakeFirst();

    // Existing organizers and accounts with conflicting slugs or emails keep
    // their ownership. Only stable fixture IDs can receive seed memberships.
    if (!seededOrganizer) continue;

    await trx
      .insertInto("users")
      .values({
        id: adminId,
        email: `admin@${organizer.slug}.gather.test`,
        display_name: `${organizer.name} Admin`,
        role: "customer",
        password_hash: passwordHash,
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    const admin = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", adminId)
      .executeTakeFirst();

    if (admin)
      await trx
        .insertInto("organizer_memberships")
        .values({ organizer_id: organizerId, user_id: admin.id, role: "admin" })
        .onConflict((conflict) => conflict.doNothing())
        .execute();

    await insertIfNew(trx, "media_assets", {
      id: mediaId,
      organizer_id: organizerId,
      kind: "image",
      source: "sample",
      url: organizer.image,
    });
    await trx
      .insertInto("packages")
      .values({
        id: scenarioId(`gather:package:${organizer.slug}`),
        organizer_id: organizerId,
        name: "Signature Celebration",
        slug: "signature-celebration",
        description: organizer.packageDescription,
        max_guests: 80,
        price: organizer.price,
        thumbnail_media_id: mediaId,
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    await trx
      .insertInto("services")
      .values({
        id: scenarioId(`gather:service:${organizer.slug}`),
        organizer_id: organizerId,
        name: organizer.serviceName,
        slug: "reception-styling",
        description: organizer.serviceDescription,
        fixed_price_pesos: 12000,
        included_hours: 4,
        hourly_rate_pesos: 3000,
        thumbnail_media_id: mediaId,
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    await trx
      .insertInto("business_information")
      .values({
        organizer_id: organizerId,
        id: 1,
        information: {
          about: {
            name: organizer.name,
            tagline: organizer.serviceDescription,
          },
          contact: { email: `hello@${organizer.slug}.gather.test` },
        },
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    await seedShowcase(trx, organizer, organizerId, admin?.id ?? null);
  }
}
