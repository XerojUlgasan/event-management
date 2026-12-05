import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { listOrganizerInquiryMembershipsData } from "../../data/auth/list-organizer-inquiry-memberships.js";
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
  const organizers = await listOrganizerInquiryMembershipsData(
    c.get("db"),
    user.id,
    user.role,
  ).execute();

  if (!organizers.length)
    return jsonError(c, "Organizer membership required", 403);

  return c.json(
    {
      organizers: organizers.map(({ id, slug, name }) => ({ id, slug, name })),
    },
    200,
  );
};
