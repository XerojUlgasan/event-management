import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import { requireSession } from "../../middleware/auth.js";
import {
  nameOrganizerBusiness,
  readOrganizerDraft,
  readOrganizerOnboarding,
  saveOrganizerDraft,
  startOrganizerOnboardingCheckout,
} from "../../services/organizer-subscriptions/onboarding.js";
import { starterPlan } from "../../services/organizer-subscriptions/plans.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { organizerSummarySchema } from "../auth/profile.js";
import { body, errors } from "../booking-requests/http.js";
import { response } from "../organizers/http.js";
import { organizerSlugSchema } from "../organizers/schemas.js";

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

const businessName = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((name) => !name.includes("\0"), "Invalid business name");

const checkoutSchema = z.object({
  paymentId: z.uuid(),
  checkoutUrl: z.url(),
  expiresAt: z.iso.datetime(),
});

const requireCustomerAccount = createMiddleware<HonoEnv>(async (c, next) => {
  if (c.get("session").user.role === "super_admin")
    return jsonError(c, "Customer access required", 403);

  await next();
});

routes.use(`${basePath}/*`, requireSession, requireCustomerAccount);

for (const path of ["draft", "checkout", "business"])
  routes.use(
    `${basePath}/${path}`,
    bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
  );

routes.openapi(
  createRoute({
    method: "get",
    path: `${basePath}/draft`,
    tags,
    request: {
      query: z.object({
        organizerId: z.uuid().optional(),
        checkPayment: z.literal("1").optional(),
      }),
    },
    responses: {
      200: response(
        z.object({
          organizer: organizerSummarySchema.nullable(),
          status: z.enum(["details", "ready", "open", "processing", "active"]),
          needsDetails: z.boolean(),
          plans: z.array(
            z.object({
              code: z.string(),
              name: z.string(),
              amountMinor: z.number().int(),
              currency: z.string(),
              termMonths: z.number().int(),
            }),
          ),
          checkout: checkoutSchema.nullable(),
        }),
        "Organizer draft and checkout status",
      ),
      400: errors[400],
      401: errors[401],
      403: errors[403],
      404: errors[404],
    },
  }),
  async (c) => {
    const { organizerId, checkPayment } = c.req.valid("query");
    const status = await readOrganizerDraft(
      c.get("db"),
      c.get("session").user.id,
      organizerId,
      checkPayment === "1",
    );

    return status
      ? c.json(status, 200)
      : jsonError(c, "Organizer not found", 404);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: `${basePath}/draft`,
    tags,
    request: {
      body: body(
        z.strictObject({
          name: businessName,
          slug: organizerSlugSchema
            .trim()
            .max(160)
            .regex(
              /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
              "Use lowercase letters, numbers, and hyphens for the storefront address",
            ),
        }),
      ),
    },
    responses: {
      200: response(
        z.object({ organizer: organizerSummarySchema }),
        "Saved organizer draft",
      ),
      400: errors[400],
      401: errors[401],
      403: errors[403],
      409: errors[409],
    },
  }),
  async (c) => {
    const saved = await saveOrganizerDraft(
      c.get("db"),
      c.get("session").user.id,
      c.req.valid("json"),
    );

    if (saved.kind === "forbidden")
      return jsonError(c, "Customer access required", 403);

    if (saved.kind === "slug_taken")
      return jsonError(c, "This storefront address is already taken", 409);

    return c.json({ organizer: saved.organizer }, 200);
  },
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
    request: {
      body: {
        ...body(
          z.union([
            z.strictObject({
              organizerId: z.uuid(),
              planCode: z.literal(starterPlan.code),
            }),
            z.strictObject({}),
          ]),
        ),
        required: false,
      },
    },
    responses: {
      200: response(checkoutSchema, "Starter hosted checkout"),
      400: errors[400],
      401: errors[401],
      403: errors[403],
      404: errors[404],
      409: errors[409],
      503: { ...errors[409], description: "Checkout temporarily unavailable" },
    },
  }),
  async (c) => {
    const input = c.req.valid("json");

    try {
      const result = await startOrganizerOnboardingCheckout(
        c.get("db"),
        c.get("session").user.id,
        input?.organizerId,
      );

      if (result.kind === "not_found")
        return jsonError(c, "Organizer not found", 404);

      if (result.kind === "unavailable")
        return jsonError(c, "Checkout is temporarily unavailable", 503);

      if (result.kind === "checkout") return c.json(result.checkout, 200);

      return jsonError(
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
          name: businessName,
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
