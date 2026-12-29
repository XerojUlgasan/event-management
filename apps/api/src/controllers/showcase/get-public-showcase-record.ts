import { publishedActive } from "../../data/organizers/published-active.js";
import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { showcaseDto } from "../../services/showcase/showcase-dto.js";
import { idParams, slugParams } from "./schemas.js";

export const getPublicShowcaseRecordRoute = createRoute({
  method: "get",
  path: "/showcase-records/{slug}",
  tags: ["Showcase"],
  request: { params: slugParams, query: idParams.partial() },
  responses: {
    200: { description: "Published showcase record" },
    404: { description: "Not found" },
  },
});

export const getPublicShowcaseRecordRouteHandler: AppRouteHandler<
  typeof getPublicShowcaseRecordRoute
> = async (c) => {
  const { slug } = c.req.valid("param");
  const { id } = c.req.valid("query");
  const db = c.get("db");

  const record = await db
    .selectFrom("showcase_records")
    .select("showcase_records.id")
    .where("showcase_records.slug", "=", slug)
    .$if(id !== undefined, (query) =>
      query.where("showcase_records.id", "=", id!),
    )
    .where("showcase_records.published_at", "is not", null)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("organizers")
          .select("organizers.id")
          .whereRef("organizers.id", "=", "showcase_records.organizer_id")
          .where(publishedActive("organizers")),
      ),
    )
    .executeTakeFirst();

  const dto = record ? await showcaseDto(db, { id: record.id }) : null;

  if (!dto || dto.publishedAt === null)
    return c.json({ error: "Showcase not found." }, 404);

  return c.json(dto, 200);
};
