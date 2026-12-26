import { StorefrontClosedError } from "../../data/messages/storefront-availability.js";
import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import {
  createMessageData,
  InquiryMessageError,
} from "../../data/messages/create-message.js";
import { messageDto } from "../../services/messages/message-response.js";
import { adminMessageResultSchema } from "../messages/schemas.js";
import { replySchema, resourceParams } from "./schemas.js";
import { response } from "./http.js";
import { body, errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const sendOrganizerReplyRoute = createRoute({
  method: "post",
  path: "/organizer-workspaces/{slug}/conversations/{id}/messages",
  tags: ["Organizers"],
  request: { params: resourceParams, body: body(replySchema) },
  responses: {
    201: response(adminMessageResultSchema, "Organizer reply sent"),
    ...errors,
  },
});

export const sendOrganizerReplyRouteHandler: AppRouteHandler<
  typeof sendOrganizerReplyRoute
> = async (c) => {
  const { id } = c.req.valid("param");
  const input = c.req.valid("json");

  try {
    const result = await createMessageData(
      c.get("db"),
      id,
      c.get("session").user.id,
      "admin",
      input.body,
      input.requestId,
      [],
      [],
      false,
      c.get("organizer").id,
      c.get("organizer").inquiryOnly,
      input,
    );

    if (!result) throw new Error("Message persistence failed");

    return c.json(
      {
        message: messageDto(result.message),
        aiEnabled: result.aiEnabled,
        aiVersion: result.aiVersion,
        aiHandoff: result.aiHandoff,
      },
      201,
    );
  } catch (error) {
    if (error instanceof StorefrontClosedError)
      return c.json({ error: error.message, code: "storefront_closed" }, 409);

    if (
      error instanceof InquiryMessageError ||
      (error instanceof Error && error.message === "Message request conflict")
    )
      return jsonError(c, error.message, 409);

    if (error instanceof Error && error.message === "Conversation not found")
      return jsonError(c, error.message, 404);

    throw error;
  }
};
