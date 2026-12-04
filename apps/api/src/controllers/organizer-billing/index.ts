import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import {
  getAllowedWebOrigins,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import {
  requireOrganizerAdmin,
  requireSession,
} from "../../middleware/auth.js";
import {
  BillingError,
  cancelOrganizerSubscription,
  getOrganizerBilling,
  startOrganizerCheckout,
} from "../../services/billing/organizer-billing.js";
import {
  invoiceStatuses,
  PayMongoError,
  subscriptionStatuses,
} from "../../services/billing/paymongo.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { response } from "../organizers/http.js";

const routes = new OpenAPIHono<HonoEnv>();

const path = "/organizer/billing";

const slug = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const tag = ["Organizer billing"];

const explicitOrganizer = { headers: z.object({ "x-organizer-slug": slug }) };

const errorSchema = z.object({ error: z.string() });

const errors = {
  400: response(errorSchema, "Invalid billing request"),
  401: response(errorSchema, "Sign-in is required"),
  403: response(errorSchema, "Organizer admin access is required"),
  409: response(errorSchema, "Subscription is unavailable for this action"),
  503: response(errorSchema, "Test provider is unavailable"),
};

const billingSchema = z.object({
  tier: z.object({
    key: z.string(),
    name: z.string(),
    amountCentavos: z.number().int(),
    currency: z.literal("PHP"),
    interval: z.literal("month"),
  }),
  checkoutAvailable: z.boolean(),
  subscription: z
    .object({
      id: z.uuid(),
      status: z.enum(subscriptionStatuses),
      currentPeriodStart: z.iso.date().nullable(),
      currentPeriodEnd: z.iso.date().nullable(),
    })
    .nullable(),
  invoices: z.array(
    z.object({
      id: z.uuid(),
      amountCentavos: z.number().int(),
      currency: z.literal("PHP"),
      status: z.enum(invoiceStatuses),
      dueDate: z.iso.date().nullable(),
      paidAt: z.iso.datetime().nullable(),
    }),
  ),
});

async function authorize(
  c: Parameters<typeof requireSession>[0],
  next: () => Promise<void>,
) {
  if (!slug.safeParse(c.req.header("X-Organizer-Slug")).success) {
    return jsonError(
      c,
      "Select an organizer workspace before opening billing",
      400,
    );
  }

  await next();
}

routes.use(path, requireSession, authorize, requireOrganizerAdmin);
routes.use(
  `${path}/*`,
  requireSession,
  authorize,
  requireOrganizerAdmin,
  bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
);

routes.onError((error, c) => {
  if (error instanceof BillingError)
    return jsonError(c, error.message, error.status);

  if (error instanceof PayMongoError) {
    return jsonError(
      c,
      "PayMongo could not confirm the billing request. Refresh billing and try again.",
      503,
    );
  }

  console.error("Organizer billing request failed");

  return jsonError(c, "Unable to complete the billing request", 500);
});

routes.openapi(
  createRoute({
    method: "get",
    path,
    tags: tag,
    request: explicitOrganizer,
    responses: {
      ...errors,
      200: response(
        billingSchema,
        "Organizer test subscription and invoice history",
      ),
    },
  }),
  async (c) =>
    c.json(await getOrganizerBilling(c.get("db"), c.get("organizer").id), 200),
);

routes.openapi(
  createRoute({
    method: "post",
    path: `${path}/checkout`,
    tags: tag,
    request: explicitOrganizer,
    responses: {
      ...errors,
      200: response(
        z.object({ redirectUrl: z.url().nullable() }),
        "Maya authorization URL when ready",
      ),
    },
  }),
  async (c) => {
    const organizerId = c.get("organizer").id;
    const { display_name: displayName, email } = c.get("session").user;
    const origins = getAllowedWebOrigins();

    const origin =
      origins.find((allowed) => allowed === c.req.header("Origin")) ??
      origins[0];

    if (!origin)
      return jsonError(c, "The billing return URL is unavailable", 503);

    const returnUrl = new URL(
      `/app/organizers/${organizerId}/billing?paymongo=return`,
      origin,
    );

    return c.json(
      await startOrganizerCheckout(
        c.get("db"),
        organizerId,
        { displayName, email },
        returnUrl.href,
      ),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: `${path}/cancel`,
    tags: tag,
    request: {
      ...explicitOrganizer,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ subscriptionId: z.uuid() }).strict(),
          },
        },
      },
    },
    responses: {
      ...errors,
      200: response(
        billingSchema,
        "Saved subscription and invoice history after cancellation",
      ),
    },
  }),
  async (c) => {
    const { subscriptionId } = c.req.valid("json");

    return c.json(
      await cancelOrganizerSubscription(
        c.get("db"),
        c.get("organizer").id,
        subscriptionId,
      ),
      200,
    );
  },
);

export default routes;
