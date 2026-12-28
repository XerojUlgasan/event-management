import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { json, errors, body, idParams } from "../packages/http.js";
import {
  serviceEditSchema,
  adminSchema,
  updateConflictSchema,
} from "./schemas.js";
import { updateServiceService } from "../../services/services/update-service.js";

export const updateOrganizerServiceRoute = createRoute({
  method: "put",
  path: "/admin/organizer-catalog/services/{id}",
  tags: ["Organizer catalog"],
  request: {
    params: idParams,
    body: body(serviceEditSchema),
  },
  responses: {
    200: { content: json(adminSchema), description: "Saved service" },
    ...errors,
    409: {
      content: json(updateConflictSchema),
      description: "Stale service, or packages to confirm",
    },
  },
});

export const updateOrganizerServiceRouteHandler: AppRouteHandler<
  typeof updateOrganizerServiceRoute
> = async (c) => {
  const value = await updateServiceService(
    c.get("db"),
    c.req.valid("param").id,
    c.req.valid("json"),
    c.get("session").user.id,
    c.get("organizer").id,
  );

  if ("status" in value) {
    if ("packages" in value)
      return c.json(
        { error: value.message, code: value.code, packages: value.packages },
        409,
      );

    return jsonError(c, value.message, value.status);
  }

  return c.json(value, 200);
};
