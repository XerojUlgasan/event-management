import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { organizerSchema } from "@event-management/contracts/organizers";
import { organizerSlugHeader } from "../../middleware/organizer.js";
import type { HonoEnv } from "../../types/hono.js";
import { requireSession } from "../../middleware/auth.js";
import { listAdminOrganizers } from "../../data/organizers/organizer-access.js";
import { openapiJson } from "../../utils/openapi.js";

const error = openapiJson(z.object({ error: z.string() }));

const organizerRoute = createRoute({
  method: "get",
  path: "/organizer",
  tags: ["Organizers"],
  request: {
    headers: z.object({ [organizerSlugHeader]: z.string().optional() }),
  },
  responses: {
    200: {
      content: openapiJson(organizerSchema),
      description: "Public organizer identity",
    },
    400: { content: error, description: "Invalid organizer slug" },
    404: { content: error, description: "Organizer not found" },
  },
});

const accountOrganizersRoute = createRoute({
  method: "get",
  path: "/account/organizers",
  tags: ["Organizers"],
  responses: {
    200: {
      content: openapiJson(z.object({ organizers: z.array(organizerSchema) })),
      description: "Organizers administered by the signed-in account",
    },
    400: { content: error, description: "Unexpected organizer header" },
    401: { content: error, description: "Not signed in" },
  },
});

const routes = new OpenAPIHono<HonoEnv>();

routes.openapi(organizerRoute, (c) => {
  const organizer = c.get("organizer");

  if (!organizer) return c.json({ error: "Organizer not found" }, 404);

  return c.json({ slug: organizer.slug, name: organizer.name }, 200);
});

routes.use("/account/organizers", requireSession);
routes.openapi(accountOrganizersRoute, async (c) => {
  const userId = c.get("session").user.id;
  const organizers = await listAdminOrganizers(c.get("db"), userId);

  return c.json({ organizers }, 200);
});

export default routes;
