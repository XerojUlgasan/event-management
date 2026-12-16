import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppRouteHandler, HonoEnv } from "../../types/hono.js";
import { threadSchema } from "./schemas.js";
import { errors, json } from "./http.js";
import { createCustomerConversationService } from "../../services/messages/create-customer-conversation.js";

async function startConversation(c: Context<HonoEnv>, kind?: "salikha") {
  return c.json(
    await createCustomerConversationService(
      c.get("db"),
      c.get("session").user.id,
      kind,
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
  summary: "Start a new customer conversation",
  middleware: [allowEmptyConversationBody] as const,
  request: {
    body: {
      content: json(z.object({ kind: z.literal("salikha").optional() })),
    },
  },
  responses: {
    201: { content: json(threadSchema), description: "New conversation" },
    400: errors[400],
    401: errors[401],
    403: errors[403],
  },
});

export const createCustomerConversationRouteHandler: AppRouteHandler<
  typeof createCustomerConversationRoute
> = (c) => startConversation(c, c.req.valid("json").kind);
