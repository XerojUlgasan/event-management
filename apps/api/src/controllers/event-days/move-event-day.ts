import { findManagedEventDay } from "../../data/organizers/admin-organizer-access.js";
import { createRoute } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import * as service from "../../services/event-days/move-event-day.js";
import type { AppRouteHandler } from "../../types/hono.js";
import { body } from "../booking-requests/http.js";
import { organizerSlotFailure } from "../../services/venue-reservations/booking-slots.js";
import {
  organizerConflictResponse,
  organizerError,
} from "../organizer-operations/venue-conflict.js";
import { EventDayError } from "../../services/event-days/event-days.js";
import { params, response, schedule, tags } from "./schemas.js";

export const moveEventDayRoute = createRoute({
  method: "post",
  path: "/admin/event-days/{id}/move",
  tags,
  request: { params, body: body(schedule) },
  responses: { ...response, 409: organizerConflictResponse },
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
    if (e instanceof EventDayError) return jsonError(c, e.message, e.status);

    const { error, status, venueConflict } = organizerSlotFailure(e);

    return organizerError(c, error, status, venueConflict);
  }
};
