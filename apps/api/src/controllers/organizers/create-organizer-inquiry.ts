import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { createOrganizerInquiry } from "../../services/organizers/create-inquiry.js";
import { inquirySchema, inquiryParams } from "./schemas.js";
import { response } from "./http.js";
import { body, errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const createOrganizerInquiryRoute = createRoute({
  method: "post",
  path: "/organizers/{organizerId}/inquiries",
  tags: ["Organizers"],
  request: { params: inquiryParams, body: body(inquirySchema) },
  responses: {
    201: response(
      z.object({
        inquiryId: z.string().uuid(),
        conversationId: z.string().uuid(),
      }),
      "Inquiry submitted",
    ),
    ...errors,
    409: response(
      z.object({
        error: z.string(),
        code: z.literal("subscription_inactive").optional(),
      }),
      "Organizer unavailable",
    ),
    404: response(
      z.object({
        error: z.string(),
        code: z
          .enum([
            "listing_unavailable",
            "storefront_closed",
            "subscription_inactive",
          ])
          .optional(),
        resourceId: z.string().uuid().optional(),
      }),
      "Listing or storefront unavailable",
    ),
  },
});

export const createOrganizerInquiryRouteHandler: AppRouteHandler<
  typeof createOrganizerInquiryRoute
> = async (c) => {
  const user = c.get("session").user;
  const input = c.req.valid("json");

  if (user.role === "super_admin")
    return jsonError(c, "Customer access required", 403);

  if (input.expectedCustomerId && input.expectedCustomerId !== user.id)
    return jsonError(
      c,
      "Your session changed. Sign in again before sending.",
      403,
    );

  const inquiry = await createOrganizerInquiry(
    c.get("db"),
    c.req.valid("param").organizerId,
    user.id,
    input,
  );

  return "message" in inquiry
    ? "code" in inquiry
      ? inquiry.code === "subscription_inactive"
        ? c.json({ error: inquiry.message, code: inquiry.code }, 409)
        : c.json(
            {
              error: inquiry.message,
              code: inquiry.code,
              ...("resourceId" in inquiry
                ? { resourceId: inquiry.resourceId }
                : {}),
            },
            404,
          )
      : jsonError(c, inquiry.message, inquiry.status)
    : c.json(inquiry, 201);
};
