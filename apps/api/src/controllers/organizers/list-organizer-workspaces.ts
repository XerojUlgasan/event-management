import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { organizerWorkspaces } from "../../data/organizers/organizers.js";
import { workspaceSchema } from "./schemas.js";
import { response } from "./http.js";
import { errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const listOrganizerWorkspacesRoute = createRoute({
  method: "get",
  path: "/organizer-workspaces",
  tags: ["Organizers"],
  responses: {
    200: response(
      z.object({ organizers: z.array(workspaceSchema) }),
      "Organizer memberships",
    ),
    401: errors[401],
    403: errors[403],
  },
});

export const listOrganizerWorkspacesRouteHandler: AppRouteHandler<
  typeof listOrganizerWorkspacesRoute
> = async (c) => {
  const user = c.get("session").user;
  const organizers = await organizerWorkspaces(c.get("db"), user.id)
    .orderBy("o.name")
    .orderBy("o.slug")
    .execute();

  if (!organizers.length)
    return jsonError(c, "Organizer admin access required", 403);

  return c.json({ organizers }, 200);
};
