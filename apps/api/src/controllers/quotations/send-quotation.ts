import { authorizeManagedBooking } from "../../middleware/admin-organizer-access.js";
import { createRoute, z } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import { sendQuotationService } from "../../services/quotations/send-quotation.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { body, errors, json } from "../booking-requests/http.js";
import { quoteResult } from "./responses.js";
import { idParams, sendBody } from "./schemas.js";

export const sendQuotationRoute = createRoute({
  method: "post",
  path: "/admin/booking-requests/{id}/quotations/send",
  middleware: [authorizeManagedBooking] as const,
  tags: ["Quotations"],
  request: { params: idParams, body: body(sendBody) },
  responses: {
    200: quoteResult,
    ...errors,
    409: {
      ...errors[409],
      content: json(
        z.object({
          error: z.string(),
          code: z
            .enum(["quotation_day_changed", "quotation_days_changed"])
            .optional(),
          resourceId: z.string().uuid().optional(),
        }),
      ),
    },
  },
});

export const sendQuotationRouteHandler: AppRouteHandler<
  typeof sendQuotationRoute
> = async (c) => {
  const r = await sendQuotationService(
    c.get("db"),
    c.req.valid("param").id,
    c.get("session").user.id,
    c.req.valid("json"),
  );

  if (!("message" in r)) return c.json({ quotation: r }, 200);

  if ("code" in r && r.code === "quotation_days_changed")
    return c.json({ error: r.message, code: r.code }, 409);

  if (
    "code" in r &&
    r.code === "quotation_day_changed" &&
    "resourceId" in r &&
    typeof r.resourceId === "string"
  )
    return c.json(
      { error: r.message, code: r.code, resourceId: r.resourceId },
      409,
    );

  return jsonError(c, r.message, r.status);
};
