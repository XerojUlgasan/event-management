import {
  dayChangeDecisionSchema,
  dayChangeRequestQuerySchema,
} from "@event-management/contracts/booking-requests";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import {
  requireOrganizerAdmin,
  requireSession,
} from "../../middleware/auth.js";
import {
  decideDayChangeRequest,
  listDayChangeRequests,
} from "../../services/booking-requests/day-change-requests.js";
import type { HonoEnv } from "../../types/hono.js";
import {
  dayChangeResponse,
  dayChangesResponse,
} from "../booking-requests/day-change-requests.js";
import { body, errors } from "../booking-requests/http.js";
import {
  organizerConflictResponse,
  organizerError,
} from "../organizer-operations/venue-conflict.js";
import { slugParams } from "./schemas.js";

export function registerOrganizerDayChangeRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizers/{slug}/change-requests",
      tags: ["Organizers"],
      middleware: [requireSession, requireOrganizerAdmin],
      request: { params: slugParams, query: dayChangeRequestQuerySchema },
      responses: { ...errors, 200: dayChangesResponse },
    }),
    async (c) => {
      return c.json(
        {
          requests: await listDayChangeRequests(
            c.get("db"),
            {
              organizerId: c.get("organizer").id,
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
      path: "/organizers/{slug}/change-requests/{requestId}/decision",
      tags: ["Organizers"],
      middleware: [
        requireSession,
        requireOrganizerAdmin,
        bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
      ],
      request: {
        params: slugParams.extend({ requestId: z.uuid() }),
        body: body(dayChangeDecisionSchema),
      },
      responses: {
        ...errors,
        409: organizerConflictResponse,
        200: dayChangeResponse,
      },
    }),
    async (c) => {
      const result = await decideDayChangeRequest(
        c.get("db"),
        c.get("organizer").id,
        c.get("session").user.id,
        c.req.valid("param").requestId,
        c.req.valid("json"),
      );

      if ("error" in result)
        return organizerError(
          c,
          result.error,
          result.status,
          result.venueConflict,
        );

      return c.json({ request: result.request }, 200);
    },
  );
}
