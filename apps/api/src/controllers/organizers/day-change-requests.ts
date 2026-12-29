import { dayChangeDeclineReasonSchema } from "@event-management/contracts/booking-requests";
import { acknowledgedDailyCapacitySchema } from "@event-management/contracts/daily-capacity";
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
  jsonDailyCapacityError,
  jsonError,
} from "../../utils/service-result.js";
import {
  dayChangeResponse,
  dayChangesResponse,
} from "../booking-requests/day-change-requests.js";
import {
  body,
  dailyCapacityConflict,
  errors,
} from "../booking-requests/http.js";
import { slugParams } from "./schemas.js";

export function registerOrganizerDayChangeRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizers/{slug}/change-requests",
      tags: ["Organizers"],
      middleware: [requireSession, requireOrganizerAdmin],
      request: { params: slugParams },
      responses: { ...errors, 200: dayChangesResponse },
    }),
    async (c) =>
      c.json(
        {
          requests: await listDayChangeRequests(c.get("db"), {
            organizerId: c.get("organizer").id,
          }),
        },
        200,
      ),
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
        body: body(
          z.discriminatedUnion("decision", [
            z.strictObject({
              decision: z.literal("approve"),
              availabilityConfirmed: z.boolean().optional(),
              acknowledgedDailyCapacity:
                acknowledgedDailyCapacitySchema.optional(),
            }),
            z.strictObject({
              decision: z.literal("decline"),
              declineReason: dayChangeDeclineReasonSchema,
            }),
          ]),
        ),
      },
      responses: {
        ...errors,
        409: dailyCapacityConflict,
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
        return result.dailyCapacity?.length
          ? jsonDailyCapacityError(
              c,
              result.error,
              result.status,
              result.dailyCapacity,
            )
          : jsonError(c, result.error, result.status);

      return c.json({ request: result.request }, 200);
    },
  );
}
