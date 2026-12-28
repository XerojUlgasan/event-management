import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { contentSchema } from "./schemas.js";
import { body, errors, idParams, result } from "./http.js";
import { updatePackageService } from "../../services/packages/update-package.js";

export const updateOrganizerPackageRoute = createRoute({
  method: "put",
  path: "/admin/organizer-catalog/packages/{id}",
  tags: ["Organizer catalog"],
  request: {
    params: idParams,
    body: body(
      contentSchema.safeExtend({ expectedUpdatedAt: z.string().datetime() }),
    ),
  },
  responses: { 200: result, ...errors },
});

export const updateOrganizerPackageRouteHandler: AppRouteHandler<
  typeof updateOrganizerPackageRoute
> = async (c) => {
  const value = await updatePackageService(
    c.get("db"),
    c.req.valid("param").id,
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

  return c.json(value, 200);
};
