import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { listOrganizerDirectory } from "../../services/organizers/catalog.js";
import { organizerSchema } from "./schemas.js";
import { response } from "./http.js";

export const listOrganizerDirectoryRoute = createRoute({
  method: "get",
  path: "/organizer-directory",
  tags: ["Organizers"],
  responses: {
    200: response(
      z.object({ organizers: z.array(organizerSchema) }),
      "Organizer directory",
    ),
  },
});

export const listOrganizerDirectoryRouteHandler: AppRouteHandler<
  typeof listOrganizerDirectoryRoute
> = async (c) => c.json(await listOrganizerDirectory(c.get("db")), 200);
