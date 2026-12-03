import { businessInformationSchema } from "@event-management/contracts/business-information";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  publicOrganizers,
  publishedPackages,
  publishedServices,
  publishedShowcases,
} from "../../data/organizers/organizers.js";
import { readCatalogSectionsService } from "../catalog-canvas/read-catalog-sections.js";

type OrganizerRow = Awaited<
  ReturnType<ReturnType<typeof publicOrganizers>["execute"]>
>[number];

function organizerDto(row: OrganizerRow) {
  const { about, location } = businessInformationSchema.parse(
    row.information ?? {},
  );

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    location:
      [location.city, location.province].filter(Boolean).join(", ") || null,
    description:
      about.description || about.introduction || about.tagline || null,
    imageUrl: about.logoUrl || null,
  };
}

export async function listOrganizerDirectory(db: Kysely<DB>) {
  const rows = await publicOrganizers(db)
    .orderBy("o.name")
    .orderBy("o.slug")
    .execute();

  return { organizers: rows.map(organizerDto) };
}

const catalogMediaUrl = (id: string | null) =>
  id ? `/v1/catalog-media/${id}` : null;

export async function getOrganizerCatalog(db: Kysely<DB>, slug: string) {
  const row = await publicOrganizers(db)
    .where("o.slug", "=", slug)
    .executeTakeFirst();

  if (!row) return null;

  const [packages, services, showcases] = await Promise.all([
    publishedPackages(db, row.id)
      .select([
        "id",
        "slug",
        "name",
        "description",
        "thumbnail_media_id",
        "max_guests",
        "price",
      ])
      .orderBy("name")
      .orderBy("id")
      .execute(),
    publishedServices(db, row.id)
      .select([
        "id",
        "slug",
        "name",
        "description",
        "thumbnail_media_id",
        "fixed_price_pesos",
      ])
      .orderBy("name")
      .orderBy("id")
      .execute(),
    publishedShowcases(db, row.id)
      .select(["id", "slug", "title", "description", "cover_media_id"])
      .orderBy("title")
      .orderBy("id")
      .execute(),
  ]);

  return {
    organizer: organizerDto(row),
    items: [
      ...(await Promise.all(
        packages.map(async (item) => ({
          id: item.id,
          slug: item.slug,
          collection: "packages" as const,
          name: item.name,
          description: item.description,
          imageUrl: catalogMediaUrl(item.thumbnail_media_id),
          maxGuests: item.max_guests,
          price: item.price,
          sections: await readCatalogSectionsService(db, {
            kind: "package",
            id: item.id,
            organizerId: row.id,
          }),
        })),
      )),
      ...(await Promise.all(
        services.map(async (item) => ({
          id: item.id,
          slug: item.slug,
          collection: "services" as const,
          name: item.name,
          description: item.description,
          imageUrl: catalogMediaUrl(item.thumbnail_media_id),
          price: item.fixed_price_pesos,
          sections: await readCatalogSectionsService(db, {
            kind: "service",
            id: item.id,
            organizerId: row.id,
          }),
        })),
      )),
      ...showcases.map((item) => ({
        id: item.id,
        slug: item.slug,
        collection: "showcases" as const,
        name: item.title,
        description: item.description,
        imageUrl: `/v1/showcase-media/${item.cover_media_id}`,
      })),
    ],
  };
}
