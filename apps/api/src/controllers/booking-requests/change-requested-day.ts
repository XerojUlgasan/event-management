import {
  editDayInputSchema,
  requestedVenueChangeSchema,
} from "@event-management/contracts/booking-requests";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { changeRequestedDayService } from "../../services/booking-requests/change-requested-day.js";
import { bookingSchema } from "./schemas.js";
import { body, errors, json } from "./http.js";

const revision = z.iso.datetime({ offset: true });

export const changeRequestedDayRoute = createRoute({
  method: "post",
  path: "/booking-requests/{id}/days/{dayId}/requested-change",
  tags: ["Booking requests"],
  request: {
    params: z.object({ id: z.uuid(), dayId: z.uuid() }),
    body: body(
      z.union([
        requestedVenueChangeSchema,
        editDayInputSchema,
        z.discriminatedUnion("kind", [
          z.strictObject({
            kind: z.literal("cancel"),
            proposedDate: z.null(),
            expectedUpdatedAt: revision,
          }),
          z.strictObject({
            kind: z.literal("reschedule"),
            proposedDate: z.iso
              .date()
              .refine((date) => !date.startsWith("0000-")),
            expectedUpdatedAt: revision,
          }),
        ]),
      ]),
    ),
  },
  responses: {
    200: {
      content: json(z.object({ bookingRequest: bookingSchema })),
      description: "Requested day changed",
    },
    ...errors,
  },
});

export const changeRequestedDayRouteHandler: AppRouteHandler<
  typeof changeRequestedDayRoute
> = async (c) => {
  const { id, dayId } = c.req.valid("param");
  const result = await changeRequestedDayService(
    c.get("db"),
    id,
    dayId,
    c.get("session").user.id,
    c.req.valid("json"),
  );

  if ("message" in result) return jsonError(c, result.message, result.status);

  return c.json({ bookingRequest: result }, 200);
};
