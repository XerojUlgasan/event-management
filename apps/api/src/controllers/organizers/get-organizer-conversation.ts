import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { threadSchema } from "../messages/schemas.js";
import { resourceParams } from "./schemas.js";
import { response } from "./http.js";
import { errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const getOrganizerConversationRoute = createRoute({
  method: "get",
  path: "/organizer-workspaces/{slug}/conversations/{id}",
  tags: ["Organizers"],
  request: { params: resourceParams, query: paginationQuerySchema },
  responses: {
    200: response(threadSchema, "Organizer conversation with messages"),
    ...errors,
  },
});

export const getOrganizerConversationRouteHandler: AppRouteHandler<
  typeof getOrganizerConversationRoute
> = async (c) => {
  const db = c.get("db");
  const { limit, cursor } = c.req.valid("query");
  const conversation = await findConversationData(
    db,
    c.req.valid("param").id,
    c.get("organizer").id,
    c.get("organizer").inquiryOnly,
  );

  return conversation && !conversation.is_organizer_assistant
    ? c.json(
        await getConversationThreadService(
          db,
          conversation,
          "admin",
          limit,
          cursor,
        ),
        200,
      )
    : jsonError(c, "Conversation not found", 404);
};
