import { createRoute } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { json, errors, idParams } from "../packages/http.js";
import { adminSchema } from "./schemas.js";
import { getAdminServiceService } from "../../services/services/get-admin-service.js";

export const getOrganizerServiceRoute = createRoute({
  method: "get",
  path: "/admin/organizer-catalog/services/{id}",
  tags: ["Organizer catalog"],
  request: { params: idParams },
  responses: {
    200: { content: json(adminSchema), description: "Organizer service" },
    ...errors,
  },
});

export const getOrganizerServiceRouteHandler: AppRouteHandler<
  typeof getOrganizerServiceRoute
> = async (c) => {
  const value = await getAdminServiceService(
    c.get("db"),
    c.req.valid("param").id,
    c.get("organizer").id,
  );

  if ("status" in value) return jsonError(c, value.message, value.status);

  return c.json(value, 200);
};
