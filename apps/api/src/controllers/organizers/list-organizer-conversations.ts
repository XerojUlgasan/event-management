import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { listAdminConversationsService } from "../../services/messages/list-admin-conversations.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { adminConversationsPageSchema } from "../messages/schemas.js";
import { slugParams } from "./schemas.js";
import { response } from "./http.js";
import { errors } from "../booking-requests/http.js";

export const listOrganizerConversationsRoute = createRoute({
  method: "get",
  path: "/organizer-workspaces/{slug}/conversations",
  tags: ["Organizers"],
  request: { params: slugParams, query: paginationQuerySchema },
  responses: {
    200: response(adminConversationsPageSchema, "Organizer conversations"),
    ...errors,
  },
});

export const listOrganizerConversationsRouteHandler: AppRouteHandler<
  typeof listOrganizerConversationsRoute
> = async (c) => {
  const { limit, cursor } = c.req.valid("query");

  return c.json(
    await listAdminConversationsService(
      c.get("db"),
      limit,
      {
        organizerId: c.get("organizer").id,
        storefrontOnly: c.get("organizer").inquiryOnly || undefined,
      },
      cursor,
    ),
    200,
  );
};
