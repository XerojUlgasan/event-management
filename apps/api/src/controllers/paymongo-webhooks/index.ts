import { OpenAPIHono } from "@hono/zod-openapi";
import { config } from "../../env.js";
import { hasPayMongoTestKey } from "../../services/billing/paymongo.js";
import type { HonoEnv } from "../../types/hono.js";
import { verifyPaymongoSignature } from "../../services/paymongo-webhooks/signature.js";
import { receivePaymongoEvent } from "../../services/paymongo-webhooks/receive.js";

const routes = new OpenAPIHono<HonoEnv>();

routes.post("/webhooks/paymongo", async (c) => {
  const secret = config.PAYMONGO_WEBHOOK_SECRET?.trim();

  if (!secret || !hasPayMongoTestKey())
    return c.json({ error: "Webhook is not configured" }, 503);

  const raw = await c.req.arrayBuffer();

  if (
    !(await verifyPaymongoSignature(
      raw,
      c.req.header("Paymongo-Signature"),
      secret,
    ))
  )
    return c.json({ error: "Invalid signature" }, 401);

  let payload: unknown;

  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return c.json({ error: "Invalid payload" }, 400);
  }

  if (
    (payload as { data?: { attributes?: { livemode?: unknown } } })?.data
      ?.attributes?.livemode !== false
  )
    return c.json({ error: "Invalid mode" }, 400);

  try {
    await receivePaymongoEvent(c.get("db"), payload);

    return c.json({ received: true }, 200);
  } catch (error) {
    console.error(
      "PayMongo webhook processing failed",
      error instanceof Error ? error.message : "unknown error",
    );

    return c.json({ error: "Webhook processing failed" }, 500);
  }
});

export default routes;
