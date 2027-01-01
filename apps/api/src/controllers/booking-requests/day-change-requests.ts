import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  dayChangeRequestQuerySchema,
  dayChangeSummarySchema,
  dayChangeDetailSchema,
  existingDayChangeInputSchema,
  dayChangeProposalSchema,
  editDayInputSchema,
} from "@event-management/contracts/booking-requests";
import { body, errors, json } from "./http.js";
import {
  listDayChangeRequests,
  submitDayChangeRequest,
} from "../../services/booking-requests/day-change-requests.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";

const scheduledChangeInputSchema = z.union([
  existingDayChangeInputSchema,
  editDayInputSchema,
  z.discriminatedUnion("kind", [
    dayChangeProposalSchema.options[2],
    dayChangeProposalSchema.options[3],
  ]),
]);

export const dayChangesResponse = {
  description: "Event day change requests",
  content: json(
    z.object({
      requests: z.array(
        z.union([dayChangeSummarySchema, dayChangeDetailSchema]),
      ),
    }),
  ),
};

export const dayChangeResponse = {
  description: "Event day change request",
  content: json(z.object({ request: dayChangeSummarySchema })),
};

export function registerBookingDayChangeRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/booking-requests/mine/change-requests",
      tags: ["Booking requests"],
      request: { query: dayChangeRequestQuerySchema },
      responses: { ...errors, 200: dayChangesResponse },
    }),
    async (c) => {
      return c.json(
        {
          requests: await listDayChangeRequests(
            c.get("db"),
            {
              customerId: c.get("session").user.id,
            },
            c.req.valid("query").requestId,
          ),
        },
        200,
      );
    },
  );

  routes.openapi(
    createRoute({
      method: "post",
      path: "/booking-requests/{bookingId}/days/{dayId}/change-requests",
      tags: ["Booking requests"],
      request: {
        params: z.object({ bookingId: z.uuid(), dayId: z.uuid() }),
        body: body(scheduledChangeInputSchema),
      },
      responses: { ...errors, 200: dayChangeResponse, 201: dayChangeResponse },
    }),
    async (c) => {
      const { bookingId, dayId } = c.req.valid("param");
      const result = await submitDayChangeRequest(
        c.get("db"),
        c.get("session").user.id,
        bookingId,
        dayId,
        c.req.valid("json"),
      );

      if ("error" in result) return jsonError(c, result.error, result.status);

      return c.json({ request: result.request }, result.status);
    },
  );
}
