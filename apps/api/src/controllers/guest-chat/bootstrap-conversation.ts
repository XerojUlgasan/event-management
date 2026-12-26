import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import {
  findExpiredPublishedOrganizer,
  startedConversation,
} from "../../data/messages/storefront-availability.js";
import { guestIsActive } from "../../data/guest-chat/activity.js";
import { hashSessionToken } from "../../utils/session.js";
import { getGuestChatService } from "../../services/guest-chat/get-conversation.js";
import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import type { AppRouteHandler } from "../../types/hono.js";
import { GUEST_COOKIE } from "../../utils/guest-chat.js";
import { errors, guestThreadSchema } from "./schemas.js";
import { body, json } from "../messages/http.js";
import { createGuestToken, setGuestCookie } from "../../utils/guest-chat.js";
import { resolveGuestTokenData } from "../../data/guest-chat/guest-conversation.js";
import { bootstrapGuestChatService } from "../../services/guest-chat/bootstrap-conversation.js";
import { findStorefrontOrganizer } from "../../services/venues/organizer-catalog.js";
import { organizerSlugSchema } from "../organizers/schemas.js";

export const bootstrapGuestConversationRoute = createRoute({
  method: "post",
  path: "/guest/conversation",
  tags: ["Guest chat"],
  summary: "Resume or create this browser's anonymous conversation",
  request: {
    body: body(
      z.strictObject({
        organizerSlug: organizerSlugSchema,
        resumeOnly: z.boolean().optional(),
      }),
    ),
  },
  responses: {
    200: {
      content: json(guestThreadSchema),
      description: "Anonymous conversation",
    },
    ...errors,
  },
});

export const bootstrapGuestConversationRouteHandler: AppRouteHandler<
  typeof bootstrapGuestConversationRoute
> = async (c) => {
  const db = c.get("db");
  const { organizerSlug, resumeOnly } = c.req.valid("json");
  const organizer = await findStorefrontOrganizer(db, organizerSlug);

  const presented = getCookie(c, GUEST_COOKIE);

  if (!organizer || resumeOnly) {
    const target =
      organizer ?? (await findExpiredPublishedOrganizer(db, organizerSlug));

    if (!target) return c.json({ error: "Storefront not found" }, 404);

    if (presented && (await resolveGuestTokenData(db, presented))) {
      const existing = await db
        .selectFrom("conversations as c")
        .innerJoin("guest_chat_identities as g", "g.id", "c.guest_identity_id")
        .select("c.id")
        .where("c.organizer_id", "=", target.id)
        .where("g.organizer_id", "=", target.id)
        .where("g.token_hash", "=", hashSessionToken(presented))
        .where("c.customer_id", "is", null)
        .where(guestIsActive())
        .where(({ not }) => not(organizerAssistantPredicate("c.ai_handoff")))
        .where(startedConversation())
        .orderBy("c.updated_at", "desc")
        .orderBy("c.id", "desc")
        .executeTakeFirst();

      if (existing)
        return c.json(
          await getGuestChatService(db, existing.id, presented),
          200,
        );
    }

    return c.json(
      { error: "Storefront not found", code: "storefront_closed" },
      404,
    );
  }

  const token = (await resolveGuestTokenData(db, presented))
    ? presented!
    : createGuestToken();
  const result = await bootstrapGuestChatService(db, token, organizer.id);
  setGuestCookie(c, token);

  return c.json(result, 200);
};
