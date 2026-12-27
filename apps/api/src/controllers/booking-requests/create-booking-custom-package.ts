import { authorizeManagedBooking } from "../../middleware/admin-organizer-access.js";
import { createRoute } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { idParams } from "./schemas.js";
import { json } from "./http.js";
import { saveSchema, saveResponses } from "./custom-package-schemas.js";
import { saveCustomPackageService } from "../../services/booking-requests/save-custom-package.js";

export const createBookingCustomPackageRoute = createRoute({
  method: "post",
  path: "/admin/booking-requests/{id}/custom-package",
  middleware: [authorizeManagedBooking] as const,
  tags: ["Booking requests"],
  request: {
    params: idParams,
    body: { required: true, content: json(saveSchema) },
  },
  responses: saveResponses,
});

export const createBookingCustomPackageRouteHandler: AppRouteHandler<
  typeof createBookingCustomPackageRoute
> = async (c) => {
  const result = await saveCustomPackageService(
    c.get("db"),
    c.req.valid("param").id,
    c.get("session").user.id,
    c.req.valid("json"),
    true,
  );

  if ("status" in result) {
    if ("fieldErrors" in result && result.status === 400)
      return c.json(
        { error: result.message, fieldErrors: result.fieldErrors },
        400,
      );

    return jsonError(c, result.message, result.status);
  }

  return c.json(result, 200);
};
