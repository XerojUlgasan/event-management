import { createRoute, z } from "@hono/zod-openapi";
import { findPreferredStorefrontDirectConversationData } from "../../data/messages/storefront-direct-conversation.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { organizerSlugSchema } from "../organizers/schemas.js";
import { errors, json } from "./http.js";

export const getStorefrontDefaultConversationRoute = createRoute({
  method: "get",
  path: "/messages/storefront-default-conversation",
  tags: ["Messages"],
  summary: "Find the signed-in customer's existing storefront conversation",
  request: {
    query: z.object({ organizerSlug: organizerSlugSchema }),
  },
  responses: {
    200: {
      content: json(z.object({ conversationId: z.uuid().nullable() })),
      description: "Preferred conversation ID, or null when none exists",
    },
    400: errors[400],
    401: errors[401],
    403: errors[403],
  },
});

export const getStorefrontDefaultConversationRouteHandler: AppRouteHandler<
  typeof getStorefrontDefaultConversationRoute
> = async (c) => {
  const { organizerSlug } = c.req.valid("query");
  const conversation = await findPreferredStorefrontDirectConversationData(
    c.get("db"),
    c.get("session").user.id,
    organizerSlug,
  );

  return c.json({ conversationId: conversation?.id ?? null }, 200);
};
