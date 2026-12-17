import { authorizeManagedBooking } from "../../middleware/admin-organizer-access.js";
import { createRoute } from "@hono/zod-openapi";
import { prepareQuotationService } from "../../services/quotations/prepare-quotation.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { errors } from "../booking-requests/http.js";
import { preparationResult } from "./responses.js";
import { idParams, prepareQuery } from "./schemas.js";

export const prepareQuotationRoute = createRoute({
  method: "get",
  path: "/admin/booking-requests/{id}/quotations/prepare",
  middleware: [authorizeManagedBooking] as const,
  tags: ["Quotations"],
  request: { params: idParams, query: prepareQuery },
  responses: { 200: preparationResult, ...errors },
});

export const prepareQuotationRouteHandler: AppRouteHandler<
  typeof prepareQuotationRoute
> = async (c) => {
  const result = await prepareQuotationService(
    c.get("db"),
    c.req.valid("param").id,
    Boolean(c.get("organizer")),
    c.req.valid("query").repriceItem,
  );

  return "message" in result
    ? jsonError(c, result.message, result.status)
    : c.json({ preparation: result }, 200);
};
