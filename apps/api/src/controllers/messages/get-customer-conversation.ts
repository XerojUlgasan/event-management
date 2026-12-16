import { paginationQuerySchema } from "../../utils/pagination.js";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { threadSchema } from "./schemas.js";
import { json, errors } from "./http.js";
import { getCustomerConversationService } from "../../services/messages/get-customer-conversation.js";
import { findStorefrontOrganizer } from "../../services/venues/organizer-catalog.js";
import { organizerSlugSchema } from "../organizers/schemas.js";

export const getCustomerConversationRoute = createRoute({
  method: "get",
  path: "/messages/conversation",
  tags: ["Messages"],
  summary: "Read the signed-in customer's conversation with the Clemora team",
  request: {
    query: paginationQuerySchema.extend({
      organizerSlug: organizerSlugSchema.optional(),
      kind: z.literal("storefront_direct").optional(),
    }),
  },
  responses: {
    400: errors[400],
    200: {
      content: json(threadSchema),
      description: "Conversation and messages",
    },
    401: errors[401],
    403: errors[403],
    404: errors[404],
  },
});

export const getCustomerConversationRouteHandler: AppRouteHandler<
  typeof getCustomerConversationRoute
> = async (c) => {
  const db = c.get("db");
  const { organizerSlug, kind, limit, cursor } = c.req.valid("query");

  if (kind && !organizerSlug)
    return c.json({ error: "A storefront organizer is required" }, 400);

  const organizer = organizerSlug
    ? await findStorefrontOrganizer(db, organizerSlug)
    : undefined;

  if (organizerSlug && !organizer)
    return c.json({ error: "Storefront not found" }, 404);

  return c.json(
    await getCustomerConversationService(
      db,
      c.get("session").user.id,
      limit,
      cursor,
      organizer?.id,
      kind,
    ),
    200,
  );
};
