import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { XENDIT_WEBHOOK_BODY_LIMIT_BYTES } from "../../constants/http.js";
import { processXenditWebhook } from "../../services/organizer-subscriptions/fulfill-xendit-webhook.js";
import { config } from "../../env.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";

const webhookPayload = z.record(z.string(), z.unknown());

const errorResponse = openapiJson(z.object({ error: z.string() }));

const requireCallbackToken: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const expected = config.XENDIT_WEBHOOK_SECRET?.trim();

  if (!expected)
    return c.json({ error: "Xendit webhook receiver unavailable" }, 503);

  const received = c.req.header("x-callback-token");

  if (
    !received ||
    !timingSafeEqual(
      createHash("sha256").update(received).digest(),
      createHash("sha256").update(expected).digest(),
    )
  ) {
    return c.json({ error: "Invalid Xendit callback token" }, 401);
  }

  await next();
};

const xenditWebhookRoute = createRoute({
  method: "post",
  path: "/webhooks/xendit",
  tags: ["Webhooks"],
  summary: "Process a Xendit callback after verifying its token",
  security: [{ XenditCallbackToken: [] }],
  middleware: [
    requireCallbackToken,
    bodyLimit({
      maxSize: XENDIT_WEBHOOK_BODY_LIMIT_BYTES,
      onError: (c) =>
        c.json({ error: "Xendit webhook payload is too large" }, 413),
    }),
  ] as const,
  request: { body: { required: true, content: openapiJson(webhookPayload) } },
  responses: {
    200: {
      description: "Webhook processed or already received",
      content: openapiJson(z.object({ received: z.literal(true) })),
    },
    400: {
      description: "Request must contain a JSON object",
      content: errorResponse,
    },
    401: {
      description: "Missing or invalid callback token",
      content: errorResponse,
    },
    413: {
      description: "Request exceeds the webhook body limit",
      content: errorResponse,
    },
    415: {
      description: "Request content type must be application/json",
      content: errorResponse,
    },
    503: {
      description: "Webhook receiver temporarily unavailable",
      content: errorResponse,
    },
  },
});

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return c.json({ error: "Expected a JSON object" }, 400);
  },
});

routes.openAPIRegistry.registerComponent(
  "securitySchemes",
  "XenditCallbackToken",
  {
    type: "apiKey",
    in: "header",
    name: "x-callback-token",
  },
);

routes.onError((error, c) => {
  if (error instanceof HTTPException && error.status === 400) {
    return c.json({ error: "Expected a JSON object" }, 400);
  }

  if (error instanceof HTTPException && error.status === 415) {
    return c.json({ error: "Content-Type must be application/json" }, 415);
  }

  console.error("Xendit webhook processing failed");

  return c.json({ error: "Xendit webhook receiver unavailable" }, 503);
});

routes.openapi(xenditWebhookRoute, async (c) => {
  const payload = c.req.valid("json");
  const rawBody = await c.req.text();

  if (!rawBody.trim()) return c.json({ error: "Expected a JSON object" }, 400);

  await processXenditWebhook(c.get("db"), payload, rawBody);

  return c.json({ received: true }, 200);
});

export default routes;
