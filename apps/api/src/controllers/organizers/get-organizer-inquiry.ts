import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { getBookingRequestService } from "../../services/booking-requests/get-booking-request.js";
import { bookingSchema } from "../booking-requests/schemas.js";
import { resourceParams } from "./schemas.js";
import { response } from "./http.js";
import { errors } from "../booking-requests/http.js";
import { jsonError } from "../../utils/service-result.js";

export const getOrganizerInquiryRoute = createRoute({
  method: "get",
  path: "/organizer-workspaces/{slug}/inquiries/{id}",
  tags: ["Organizers"],
  request: { params: resourceParams },
  responses: {
    200: response(
      z.object({ bookingRequest: bookingSchema }),
      "Organizer inquiry",
    ),
    ...errors,
  },
});

export const getOrganizerInquiryRouteHandler: AppRouteHandler<
  typeof getOrganizerInquiryRoute
> = async (c) => {
  const bookingRequest = await getBookingRequestService(
    c.get("db"),
    c.req.valid("param").id,
    undefined,
    c.get("organizer").id,
    c.get("organizer").inquiryOnly,
  );

  return bookingRequest
    ? c.json({ bookingRequest }, 200)
    : jsonError(c, "Inquiry not found", 404);
};
