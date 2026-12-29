import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { body, errors, json } from "./http.js";
import {
  listDayChangeRequests,
  submitDayChangeRequest,
} from "../../services/booking-requests/day-change-requests.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";

const dayChangeSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  eventDayId: z.uuid(),
  customerName: z.string(),
  eventType: z.string().nullable(),
  date: z.iso.date(),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timeZone: z.string(),
  kind: z.enum(["cancel", "reschedule"]),
  proposedDate: z.iso.date().nullable(),
  status: z.enum(["pending", "approved", "declined", "closed"]),
  declineReason: z.string().nullable(),
  replacementDayId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});

export const dayChangesResponse = {
  description: "Event day change requests",
  content: json(z.object({ requests: z.array(dayChangeSchema) })),
};

export const dayChangeResponse = {
  description: "Event day change request",
  content: json(z.object({ request: dayChangeSchema })),
};

const submitBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cancel"), proposedDate: z.null() }),
  z.strictObject({
    kind: z.literal("reschedule"),
    proposedDate: z.iso.date().refine((date) => !date.startsWith("0000-")),
  }),
]);

export function registerBookingDayChangeRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/booking-requests/mine/change-requests",
      tags: ["Booking requests"],
      responses: { ...errors, 200: dayChangesResponse },
    }),
    async (c) =>
      c.json(
        {
          requests: await listDayChangeRequests(c.get("db"), {
            customerId: c.get("session").user.id,
          }),
        },
        200,
      ),
  );

  routes.openapi(
    createRoute({
      method: "post",
      path: "/booking-requests/{bookingId}/days/{dayId}/change-requests",
      tags: ["Booking requests"],
      request: {
        params: z.object({ bookingId: z.uuid(), dayId: z.uuid() }),
        body: body(submitBody),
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
