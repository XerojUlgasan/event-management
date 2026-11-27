import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { organizerSchema } from "@event-management/contracts/organizers";
import { organizerSlugHeader } from "../../middleware/organizer.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";

const error = openapiJson(z.object({ error: z.string() }));

const route = createRoute({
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

const routes = new OpenAPIHono<HonoEnv>();

routes.openapi(route, (c) => {
  const organizer = c.get("organizer");

  if (!organizer) return c.json({ error: "Organizer not found" }, 404);

  return c.json({ slug: organizer.slug, name: organizer.name }, 200);
});

export default routes;
