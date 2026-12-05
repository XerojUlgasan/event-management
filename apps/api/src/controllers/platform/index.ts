import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { listOrganizerDirectoryData } from "../../data/organizers/list-organizer-directory.js";
import { requireSession, requireSuperAdmin } from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";
import { errorSchema, organizerSummarySchema } from "../auth/profile.js";

const platformRoutes = new OpenAPIHono<HonoEnv>();

const directorySchema = z.object({
  organizers: z.array(
    organizerSummarySchema.extend({
      location: z.string(),
      description: z.string(),
      imageUrl: z.string().nullable(),
    }),
  ),
});

const route = createRoute({
  method: "get",
  path: "/platform/organizers",
  tags: ["Platform"],
  summary: "List the platform’s registered organizer businesses",
  responses: {
    200: {
      description: "Saved organizers",
      content: openapiJson(directorySchema),
    },
    401: { description: "Sign in required", content: openapiJson(errorSchema) },
    403: {
      description: "Super Admin required",
      content: openapiJson(errorSchema),
    },
  },
});

platformRoutes.use("/platform/*", requireSession, requireSuperAdmin);
platformRoutes.openapi(route, async (c) =>
  c.json({ organizers: await listOrganizerDirectoryData(c.get("db")) }, 200),
);
platformRoutes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-directory",
    tags: ["Organizer catalog"],
    summary: "Browse public organizer profiles",
    responses: {
      200: {
        description: "Organizer profiles",
        content: openapiJson(directorySchema),
      },
    },
  }),
  async (c) =>
    c.json(
      { organizers: await listOrganizerDirectoryData(c.get("db"), true) },
      200,
    ),
);

export default platformRoutes;
