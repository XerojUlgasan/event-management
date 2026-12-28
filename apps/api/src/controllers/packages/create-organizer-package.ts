import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { contentSchema } from "./schemas.js";
import { errors, body, result } from "./http.js";
import { createPackageService } from "../../services/packages/create-package.js";

export const createOrganizerPackageRoute = createRoute({
  method: "post",
  path: "/admin/organizer-catalog/packages",
  tags: ["Organizer catalog"],
  request: {
    body: body(
      contentSchema.safeExtend({
        thumbnailMediaId: z.uuid({ error: "Choose a valid card thumbnail." }),
      }),
    ),
  },
  responses: { 201: result, ...errors },
});

export const createOrganizerPackageRouteHandler: AppRouteHandler<
  typeof createOrganizerPackageRoute
> = async (c) => {
  const value = await createPackageService(
    c.get("db"),
    c.req.valid("json"),
    c.get("session").user.id,
    c.get("organizer").id,
  );

  if ("status" in value) {
    if ("fieldErrors" in value && value.status === 400)
      return c.json(
        { error: value.message, fieldErrors: value.fieldErrors },
        400,
      );

    return jsonError(c, value.message, value.status);
  }

  return c.json(value, 201);
};
