import { publiclyVisibleOrganizer } from "../../data/organizer-subscriptions/subscription-expiry.js";
import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { showcaseDto } from "../../services/showcase/showcase-dto.js";
import { slugParams } from "./schemas.js";

export const getPublicShowcaseRecordRoute = createRoute({
  method: "get",
  path: "/showcase-records/{slug}",
  tags: ["Showcase"],
  request: { params: slugParams },
  responses: {
    200: { description: "Published showcase record" },
    404: { description: "Not found" },
  },
});

export const getPublicShowcaseRecordRouteHandler: AppRouteHandler<
  typeof getPublicShowcaseRecordRoute
> = async (c) => {
  const { slug } = c.req.valid("param");
  const db = c.get("db");

  const record = await db
    .selectFrom("showcase_records")
    .select("showcase_records.id")
    .where("showcase_records.slug", "=", slug)
    .where("showcase_records.published_at", "is not", null)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "showcase_records.organizer_id")
          .where(publiclyVisibleOrganizer("organizers")),
      ),
    )
    .executeTakeFirst();

  const dto = record ? await showcaseDto(db, { id: record.id }) : null;

  if (!dto || dto.publishedAt === null)
    return c.json({ error: "Showcase not found." }, 404);

  return c.json(dto, 200);
};
