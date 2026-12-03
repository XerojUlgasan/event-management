import { findManagedBooking } from "../../data/organizers/admin-organizer-access.js";
import { jsonError } from "../../utils/service-result.js";
import { createRoute, z } from "@hono/zod-openapi";
import * as service from "../../services/event-days/list-event-days.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { id, listResponse, tags } from "./schemas.js";

export const listAdminEventDaysRoute = createRoute({
  method: "get",
  path: "/admin/event-days",
  tags,
  request: { query: z.object({ bookingRequestId: id }) },
  responses: listResponse,
});

export const listAdminEventDaysRouteHandler: AppRouteHandler<
  typeof listAdminEventDaysRoute
> = async (c) => {
  const { bookingRequestId } = c.req.valid("query");

  if (
    !(await findManagedBooking(
      c.get("db"),
      bookingRequestId,
      c.get("session").user.id,
    ))
  )
    return jsonError(c, "Booking request not found", 404);

  return c.json(
    {
      eventDays: await service.listEventDaysService(
        c.get("db"),
        bookingRequestId,
      ),
    },
    200,
  );
};
