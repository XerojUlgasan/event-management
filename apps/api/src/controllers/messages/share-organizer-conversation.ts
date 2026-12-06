import { createRoute, z } from "@hono/zod-openapi";
import { shareOrganizerConversationService } from "../../services/messages/share-organizer-conversation.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { errors, idParams, json } from "./http.js";

export const shareOrganizerConversationRoute = createRoute({
  method: "post",
  path: "/messages/conversations/{id}/share-with-organizer",
  tags: ["Messages"],
  summary: "Share an organizer assistant conversation with its organizer",
  request: { params: idParams },
  responses: {
    200: {
      content: json(z.object({ aiVersion: z.number().int() })),
      description: "The organizer can access the existing conversation",
    },
    ...errors,
  },
});

export const shareOrganizerConversationRouteHandler: AppRouteHandler<
  typeof shareOrganizerConversationRoute
> = async (c) => {
  const result = await shareOrganizerConversationService(
    c.get("db"),
    c.req.valid("param").id,
    c.get("session").user.id,
  );

  return result
    ? c.json(result, 200)
    : jsonError(c, "Conversation not found", 404);
};
