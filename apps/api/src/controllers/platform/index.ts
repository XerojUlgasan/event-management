import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { listPlatformSubscriptionsData } from "../../data/organizer-subscriptions/list-platform-subscriptions.js";
import { listOrganizerDirectoryData } from "../../data/organizers/list-organizer-directory.js";
import { requireSession, requireSuperAdmin } from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";
import { errorSchema, organizerSummarySchema } from "../auth/profile.js";

const platformRoutes = new OpenAPIHono<HonoEnv>();

const organizerProfileSchema = organizerSummarySchema.extend({
  location: z.string(),
  description: z.string(),
  imageUrl: z.string().nullable(),
});

const platformAccessErrors = {
  401: { description: "Sign in required", content: openapiJson(errorSchema) },
  403: {
    description: "Super Admin required",
    content: openapiJson(errorSchema),
  },
};

const organizersRoute = createRoute({
  method: "get",
  path: "/platform/organizers",
  tags: ["Platform"],
  summary: "List the platform’s registered organizer businesses",
  responses: {
    200: {
      description: "Saved organizers",
      content: openapiJson(
        z.object({
          organizers: z.array(
            organizerProfileSchema.extend({
              publishedAt: z.iso.datetime().nullable(),
            }),
          ),
        }),
      ),
    },
    ...platformAccessErrors,
  },
});

const subscriptionsRoute = createRoute({
  method: "get",
  path: "/platform/subscriptions",
  tags: ["Platform"],
  summary: "List saved organizer subscriptions",
  responses: {
    200: {
      description: "Saved subscriptions and server time for expiry comparisons",
      content: openapiJson(
        z.object({
          subscriptions: z.array(
            z.object({
              organizerId: z.uuid(),
              organizerName: z.string(),
              planCode: z.string().nullable(),
              expiresAt: z.iso.datetime().nullable(),
            }),
          ),
          asOf: z.iso.datetime(),
        }),
      ),
    },
    ...platformAccessErrors,
  },
});

platformRoutes.use("/platform/*", requireSession, requireSuperAdmin);
platformRoutes.openapi(organizersRoute, async (c) => {
  const directory = await listOrganizerDirectoryData(c.get("db"));

  const organizers = directory.map(({ profile, publishedAt }) => ({
    ...profile,
    publishedAt,
  }));

  return c.json({ organizers }, 200);
});
platformRoutes.openapi(subscriptionsRoute, async (c) => {
  const subscriptions = await listPlatformSubscriptionsData(c.get("db"));

  return c.json({ subscriptions, asOf: new Date().toISOString() }, 200);
});
platformRoutes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-directory",
    tags: ["Organizer catalog"],
    summary: "Browse public organizer profiles",
    responses: {
      200: {
        description: "Organizer profiles",
        content: openapiJson(
          z.object({ organizers: z.array(organizerProfileSchema) }),
        ),
      },
    },
  }),
  async (c) => {
    const directory = await listOrganizerDirectoryData(c.get("db"), true);

    return c.json({ organizers: directory.map(({ profile }) => profile) }, 200);
  },
);

export default platformRoutes;
