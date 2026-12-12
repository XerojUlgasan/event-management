import { createRoute, z } from "@hono/zod-openapi";
import { initialOrganizerId } from "../../constants/organizers.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { serviceCatalogQuerySchema } from "../catalog/public-filters.js";
import { publicSchema } from "./schemas.js";
import { json, errors } from "../packages/http.js";
import { listPublicServicesPageService } from "../../services/services/list-public-services-page.js";

export const listPublicServicesRoute = createRoute({
  method: "get",
  path: "/services",
  tags: ["Services"],
  request: { query: serviceCatalogQuerySchema },
  responses: {
    200: {
      content: json(
        z.object({
          services: z.array(publicSchema),
          nextCursor: z.string().nullable(),
        }),
      ),
      description: "Public services",
    },
    ...errors,
  },
});

export const listPublicServicesRouteHandler: AppRouteHandler<
  typeof listPublicServicesRoute
> = async (c) => {
  const query = c.req.valid("query");

  return c.json(
    await listPublicServicesPageService(
      c.get("db"),
      query,
      query.forBookingRequest ? initialOrganizerId : undefined,
    ),
    200,
  );
};
