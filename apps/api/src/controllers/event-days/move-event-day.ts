import { findManagedEventDay } from "../../data/organizers/admin-organizer-access.js";
import { acknowledgedDailyCapacitySchema } from "@event-management/contracts/daily-capacity";
import { createRoute } from "@hono/zod-openapi";
import {
  jsonDailyCapacityError,
  jsonError,
} from "../../utils/service-result.js";
import * as service from "../../services/event-days/move-event-day.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { body, dailyCapacityConflict } from "../booking-requests/http.js";
import { errorResponse, params, response, schedule, tags } from "./schemas.js";

export const moveEventDayRoute = createRoute({
  method: "post",
  path: "/admin/event-days/{id}/move",
  tags,
  request: {
    params,
    body: body(
      schedule.extend({
        acknowledgedDailyCapacity: acknowledgedDailyCapacitySchema.optional(),
      }),
    ),
  },
  responses: { ...response, 409: dailyCapacityConflict },
});

export const moveEventDayRouteHandler: AppRouteHandler<
  typeof moveEventDayRoute
> = async (c) => {
  const { id } = c.req.valid("param");

  if (!(await findManagedEventDay(c.get("db"), id, c.get("session").user.id)))
    return jsonError(c, "Event day not found", 404);

  try {
    return c.json(
      {
        eventDay: await service.moveEventDayService(
          c.get("db"),
          id,
          c.req.valid("json"),
        ),
      },
      200,
    );
  } catch (e) {
    const error = errorResponse(e);

    return error.dailyCapacity?.length
      ? jsonDailyCapacityError(c, error.message, 409, error.dailyCapacity)
      : jsonError(c, error.message, error.status);
  }
};
