import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import {
  findExpiredPublishedOrganizer,
  startedConversation,
} from "../../data/messages/storefront-availability.js";
import { selectConversationColumnsData } from "../../data/messages/select-conversation-columns.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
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
  summary: "Open the signed-in customer's SALIKHA or storefront conversation",
  request: {
    query: paginationQuerySchema.extend({
      organizerSlug: organizerSlugSchema.optional(),
      resumeOnly: z.enum(["true"]).optional(),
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
  const { organizerSlug, limit, cursor, resumeOnly } = c.req.valid("query");

  const organizer = organizerSlug
    ? await findStorefrontOrganizer(db, organizerSlug)
    : undefined;

  if (organizerSlug && (!organizer || resumeOnly)) {
    const target =
      organizer ?? (await findExpiredPublishedOrganizer(db, organizerSlug));

    if (!target) return c.json({ error: "Storefront not found" }, 404);

    const existing = await selectConversationColumnsData(db)
      .where("c.organizer_id", "=", target.id)
      .where("c.customer_id", "=", c.get("session").user.id)
      .where(({ not }) => not(organizerAssistantPredicate("c.ai_handoff")))
      .where(startedConversation())
      .orderBy("c.updated_at", "desc")
      .orderBy("c.id", "desc")
      .executeTakeFirst();

    if (!existing)
      return c.json(
        { error: "Storefront not found", code: "storefront_closed" },
        404,
      );

    return c.json(
      await getConversationThreadService(
        db,
        existing,
        "customer",
        limit,
        cursor,
      ),
      200,
    );
  }

  return c.json(
    await getCustomerConversationService(
      db,
      c.get("session").user.id,
      limit,
      cursor,
      organizer?.id,
    ),
    200,
  );
};
