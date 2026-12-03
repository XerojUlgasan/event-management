import { findManagedEventDay } from "../../data/organizers/admin-organizer-access.js";
import { createRoute } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import * as service from "../../services/event-days/cancel-event-day.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { errorResponse, params, response, tags } from "./schemas.js";

export const cancelEventDayRoute = createRoute({
  method: "post",
  path: "/admin/event-days/{id}/cancel",
  tags,
  request: { params },
  responses: response,
});

export const cancelEventDayRouteHandler: AppRouteHandler<
  typeof cancelEventDayRoute
> = async (c) => {
  const { id } = c.req.valid("param");

  if (!(await findManagedEventDay(c.get("db"), id, c.get("session").user.id)))
    return jsonError(c, "Event day not found", 404);

  try {
    return c.json(
      {
        eventDay: await service.cancelEventDayService(c.get("db"), id),
      },
      200,
    );
  } catch (e) {
    const error = errorResponse(e);

    return jsonError(c, error.message, error.status);
  }
};
