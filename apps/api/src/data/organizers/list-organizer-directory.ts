import { publishedActive } from "./published-active.js";
import { currentCatalog } from "../catalog/catalog-version.js";
import {
  businessInformationSchema,
  legacyBusinessInformation,
} from "@event-management/contracts/business-information";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";

export async function listOrganizerDirectoryData(
  db: Kysely<DB>,
  onlyPublished = false,
) {
  const rows = await db
    .selectFrom("organizers as o")
    .leftJoin("business_information as b", (join) =>
      join.onRef("b.organizer_id", "=", "o.id").on("b.id", "=", 1),
    )
    .select(["o.id", "o.slug", "o.name", "o.published_at", "b.information"])
    .select((eb) =>
      eb
        .selectFrom(currentCatalog("venues", "v"))
        .select("v.thumbnail_media_id")
        .whereRef("v.organizer_id", "=", "o.id")
        .where("v.published_at", "is not", null)
        .where("v.archived_at", "is", null)
        .where("v.thumbnail_media_id", "is not", null)
        .orderBy("v.published_at", "desc")
        .orderBy("v.id")
        .limit(1)
        .as("cover_id"),
    )
    .$if(onlyPublished, (query) => query.where(publishedActive("o")))
    .orderBy("o.name")
    .orderBy("o.id")
    .execute();

  return rows.map(({ id, slug, name, published_at, information, cover_id }) => {
    const { data } = businessInformationSchema.safeParse(
      legacyBusinessInformation(information ?? {}),
    );

    return {
      profile: {
        id,
        slug,
        name,
        location: [data?.location.city, data?.location.province]
          .filter(Boolean)
          .join(", "),
        description: data?.about.description || data?.about.introduction || "",
        imageUrl: cover_id ? `/v1/catalog-media/${cover_id}` : null,
      },
      publishedAt: published_at?.toISOString() ?? null,
    };
  });
}
