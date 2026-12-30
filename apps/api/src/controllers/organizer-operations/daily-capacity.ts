import { dailyCapacityStatusSchema } from "@event-management/contracts/daily-capacity";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { getVenueDailyCapacity } from "../../services/organizers/inquiry-confirmation.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { errors, json } from "../booking-requests/http.js";
import { requireOrganizerManagement } from "./access.js";

const params = z.object({ venueId: z.uuid() });

const query = z.object({
  date: z.iso.date(),
  bookingId: z.uuid().optional(),
});

const responses = {
  ...errors,
  200: {
    content: json(dailyCapacityStatusSchema),
    description: "Organizer-only daily venue booking count",
  },
};

export function registerDailyCapacityRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizer-operations/venues/{venueId}/daily-capacity",
      tags: ["Organizer operations"],
      middleware: [requireOrganizerManagement],
      request: { params, query },
      responses,
    }),
    async (c) => {
      const { date, bookingId } = c.req.valid("query");
      const result = await getVenueDailyCapacity(c.get("db"), {
        organizerId: c.get("organizer").id,
        actorId: c.get("session").user.id,
        venueId: c.req.valid("param").venueId,
        date,
        bookingId: bookingId ?? null,
      });

      if ("status" in result)
        return jsonError(c, result.message, result.status);

      c.header("Cache-Control", "private, no-store");

      return c.json(result, 200);
    },
  );
}
