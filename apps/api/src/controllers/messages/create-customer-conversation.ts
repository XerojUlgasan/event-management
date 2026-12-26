import { findExpiredPublishedOrganizer } from "../../data/messages/storefront-availability.js";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppRouteHandler, HonoEnv } from "../../types/hono.js";
import { threadSchema } from "./schemas.js";
import { errors, json } from "./http.js";
import { createCustomerConversationService } from "../../services/messages/create-customer-conversation.js";
import { findStorefrontOrganizer } from "../../services/venues/organizer-catalog.js";
import { organizerSlugSchema } from "../organizers/schemas.js";

async function startConversation(c: Context<HonoEnv>, organizerId?: string) {
  return c.json(
    await createCustomerConversationService(
      c.get("db"),
      c.get("session").user.id,
      organizerId,
    ),
    201,
  );
}

const allowEmptyConversationBody = createMiddleware<HonoEnv>(
  async (c, next) => {
    const contentType = c.req.header("content-type") ?? "";

    if (
      /^application\/json\b/i.test(contentType) &&
      !(await c.req.text()).trim()
    )
      return startConversation(c);

    await next();
  },
);

export const createCustomerConversationRoute = createRoute({
  method: "post",
  path: "/messages/conversations",
  tags: ["Messages"],
  summary: "Start a new SALIKHA or storefront conversation",
  middleware: [allowEmptyConversationBody] as const,
  request: {
    body: {
      content: json(
        z.strictObject({ organizerSlug: organizerSlugSchema.optional() }),
      ),
    },
  },
  responses: {
    201: { content: json(threadSchema), description: "New conversation" },
    400: errors[400],
    401: errors[401],
    403: errors[403],
    404: {
      ...errors[404],
      description: "Storefront not found",
    },
  },
});

export const createCustomerConversationRouteHandler: AppRouteHandler<
  typeof createCustomerConversationRoute
> = async (c) => {
  const organizerSlug = c.req.valid("json")?.organizerSlug;

  if (!organizerSlug) return startConversation(c);

  const organizer = await findStorefrontOrganizer(c.get("db"), organizerSlug);

  if (!organizer) {
    if (await findExpiredPublishedOrganizer(c.get("db"), organizerSlug))
      return c.json(
        { error: "Storefront not found", code: "storefront_closed" },
        404,
      );

    return c.json({ error: "Storefront not found" }, 404);
  }

  return startConversation(c, organizer.id);
};
