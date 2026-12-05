import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import { requireSession } from "../../middleware/auth.js";
import {
  nameOrganizerBusiness,
  readOrganizerOnboarding,
  startOrganizerOnboardingCheckout,
} from "../../services/organizer-subscriptions/onboarding.js";
import { isXenditCheckoutConfigured } from "../../services/organizer-subscriptions/xendit.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { organizerSummarySchema } from "../auth/profile.js";
import { body, errors } from "../booking-requests/http.js";
import { response } from "../organizers/http.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return jsonError(
        c,
        result.error.issues.map(({ message }) => message).join(". "),
        400,
      );
  },
});

const basePath = "/organizer-onboarding";

const tags = ["Organizer onboarding"];

const requireCustomerAccount = createMiddleware<HonoEnv>(async (c, next) => {
  if (c.get("session").user.role === "super_admin")
    return jsonError(c, "Customer access required", 403);

  await next();
});

routes.use(`${basePath}/*`, requireSession, requireCustomerAccount);
routes.patch(
  `${basePath}/business`,
  bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
);

routes.openapi(
  createRoute({
    method: "get",
    path: basePath,
    tags,
    responses: {
      200: response(
        z.object({
          status: z.enum(["ready", "pending", "setup", "complete"]),
          organizer: organizerSummarySchema.nullable(),
        }),
        "Starter onboarding status",
      ),
      401: errors[401],
      403: errors[403],
    },
  }),
  async (c) => {
    const status = await readOrganizerOnboarding(
      c.get("db"),
      c.get("session").user.id,
    );

    return status
      ? c.json(status, 200)
      : jsonError(c, "Organizer admin access required", 403);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: `${basePath}/checkout`,
    tags,
    responses: {
      200: response(
        z.object({
          paymentId: z.uuid(),
          checkoutUrl: z.url(),
          expiresAt: z.iso.datetime(),
        }),
        "Starter hosted checkout",
      ),
      401: errors[401],
      403: errors[403],
      409: errors[409],
      503: { ...errors[409], description: "Checkout temporarily unavailable" },
    },
  }),
  async (c) => {
    if (!isXenditCheckoutConfigured())
      return jsonError(c, "Checkout is temporarily unavailable", 503);

    try {
      const checkout = await startOrganizerOnboardingCheckout(
        c.get("db"),
        c.get("session").user.id,
      );

      return checkout
        ? c.json(checkout, 200)
        : jsonError(
            c,
            "Refresh your Organizer Starter status before retrying checkout",
            409,
          );
    } catch {
      console.error("Organizer Starter onboarding checkout failed");

      return jsonError(c, "Checkout is temporarily unavailable", 503);
    }
  },
);

routes.openapi(
  createRoute({
    method: "patch",
    path: `${basePath}/business`,
    tags,
    request: {
      body: body(
        z.strictObject({
          organizerId: z.uuid().optional(),
          name: z
            .string()
            .trim()
            .min(1)
            .max(160)
            .refine((name) => !name.includes("\0"), "Invalid business name"),
        }),
      ),
    },
    responses: {
      200: response(
        z.object({ organizer: organizerSummarySchema }),
        "Saved business",
      ),
      400: errors[400],
      401: errors[401],
      403: errors[403],
      409: errors[409],
    },
  }),
  async (c) => {
    const { name, organizerId } = c.req.valid("json");
    const organizer = await nameOrganizerBusiness(
      c.get("db"),
      c.get("session").user.id,
      name,
      organizerId,
    );

    return organizer
      ? c.json({ organizer }, 200)
      : jsonError(
          c,
          "Verified Starter payment and organizer admin access required",
          409,
        );
  },
);

export default routes;
