import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { listAdminOrganizerMembershipsData } from "../../data/auth/list-admin-organizer-memberships.js";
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
  const organizers =
    user.role !== "super_admin"
      ? await listAdminOrganizerMembershipsData(c.get("db"), user.id)
      : [];

  if (!organizers.length)
    return jsonError(c, "Organizer admin access required", 403);

  return c.json(
    {
      organizers: organizers.map(({ id, slug, name }) => ({ id, slug, name })),
    },
    200,
  );
};
