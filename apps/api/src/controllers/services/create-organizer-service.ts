import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { json, errors, body } from "../packages/http.js";
import { serviceInputSchema, adminSchema } from "./schemas.js";
import { createServiceService } from "../../services/services/create-service.js";

export const createOrganizerServiceRoute = createRoute({
  method: "post",
  path: "/admin/organizer-catalog/services",
  tags: ["Organizer catalog"],
  request: {
    body: body(
      serviceInputSchema.safeExtend({
        thumbnailMediaId: z.uuid({ error: "Choose a valid card thumbnail." }),
      }),
    ),
  },
  responses: {
    201: { content: json(adminSchema), description: "Organizer service" },
    ...errors,
  },
});

export const createOrganizerServiceRouteHandler: AppRouteHandler<
  typeof createOrganizerServiceRoute
> = async (c) => {
  const value = await createServiceService(
    c.get("db"),
    c.req.valid("json"),
    c.get("session").user.id,
    c.get("organizer").id,
  );

  if ("status" in value) return jsonError(c, value.message, value.status);

  return c.json(value, 201);
};
