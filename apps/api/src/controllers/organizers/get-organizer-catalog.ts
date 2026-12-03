import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { getOrganizerCatalog } from "../../services/organizers/catalog.js";
import { catalogItemSchema, organizerSchema, slugParams } from "./schemas.js";
import { response } from "./http.js";
import { errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const getOrganizerCatalogRoute = createRoute({
  method: "get",
  path: "/organizers/{slug}/catalog",
  tags: ["Organizers"],
  request: { params: slugParams },
  responses: {
    200: response(
      z.object({
        organizer: organizerSchema,
        items: z.array(catalogItemSchema),
      }),
      "Organizer and published listings",
    ),
    400: errors[400],
    404: errors[404],
  },
});

export const getOrganizerCatalogRouteHandler: AppRouteHandler<
  typeof getOrganizerCatalogRoute
> = async (c) => {
  const catalog = await getOrganizerCatalog(
    c.get("db"),
    c.req.valid("param").slug,
  );

  return catalog
    ? c.json(catalog, 200)
    : jsonError(c, "Organizer not found", 404);
};
