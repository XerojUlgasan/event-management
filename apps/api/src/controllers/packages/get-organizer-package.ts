import { createRoute } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { errors, idParams, result } from "./http.js";
import { getAdminPackageService } from "../../services/packages/get-admin-package.js";

export const getOrganizerPackageRoute = createRoute({
  method: "get",
  path: "/admin/organizer-catalog/packages/{id}",
  tags: ["Organizer catalog"],
  request: { params: idParams },
  responses: { 200: result, ...errors },
});

export const getOrganizerPackageRouteHandler: AppRouteHandler<
  typeof getOrganizerPackageRoute
> = async (c) => {
  const row = await getAdminPackageService(
    c.get("db"),
    c.req.valid("param").id,
    c.get("organizer").id,
  );

  return row ? c.json(row, 200) : jsonError(c, "Package not found", 404);
};
