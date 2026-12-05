import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { createOrganizerInquiry } from "../../services/organizers/create-inquiry.js";
import { inquirySchema, slugParams } from "./schemas.js";
import { response } from "./http.js";
import { body, errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const createOrganizerInquiryRoute = createRoute({
  method: "post",
  path: "/organizers/{slug}/inquiries",
  tags: ["Organizers"],
  request: { params: slugParams, body: body(inquirySchema) },
  responses: {
    201: response(
      z.object({
        inquiryId: z.string().uuid(),
        conversationId: z.string().uuid(),
      }),
      "Inquiry submitted",
    ),
    ...errors,
  },
});

export const createOrganizerInquiryRouteHandler: AppRouteHandler<
  typeof createOrganizerInquiryRoute
> = async (c) => {
  const user = c.get("session").user;

  if (user.role === "super_admin")
    return jsonError(c, "Customer access required", 403);

  const inquiry = await createOrganizerInquiry(
    c.get("db"),
    c.req.valid("param").slug,
    user.id,
    c.req.valid("json"),
  );

  return "message" in inquiry
    ? jsonError(c, inquiry.message, inquiry.status)
    : c.json(inquiry, 201);
};
