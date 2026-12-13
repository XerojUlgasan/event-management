import {
  eventPreparationSchema,
  preparationActionSchema,
  staffLinkActionSchema,
  staffLinkResultSchema,
} from "@event-management/contracts/event-preparation";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  getEventPreparation,
  saveEventPreparation,
} from "../../services/booking-requests/event-preparation.js";
import { manageStaffLink } from "../../services/booking-requests/staff-timeline.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { body, errors, json } from "../booking-requests/http.js";
import { idParams } from "../booking-requests/schemas.js";
import { requireOrganizerManagement } from "./access.js";

const route = {
  path: "/organizer-operations/inquiries/{id}/preparation" as const,
  tags: ["Organizer operations"],
  middleware: [requireOrganizerManagement],
  responses: {
    ...errors,
    200: {
      description: "Private event preparation",
      content: json(eventPreparationSchema),
    },
  },
};

export function registerEventPreparationRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      ...route,
      method: "get",
      request: { params: idParams },
    }),
    async (c) => {
      const result = await getEventPreparation(c.get("db"), {
        organizerId: c.get("organizer").id,
        bookingId: c.req.valid("param").id,
      });

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );

  routes.openapi(
    createRoute({
      ...route,
      method: "post",
      request: { params: idParams, body: body(preparationActionSchema) },
    }),
    async (c) => {
      const result = await saveEventPreparation(
        c.get("db"),
        {
          organizerId: c.get("organizer").id,
          bookingId: c.req.valid("param").id,
        },
        c.req.valid("json"),
      );

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );

  routes.openapi(
    createRoute({
      ...route,
      path: `${route.path}/days/{eventDayId}/staff-link`,
      method: "post",
      request: {
        params: idParams.extend({ eventDayId: z.uuid().toLowerCase() }),
        body: body(staffLinkActionSchema),
      },
      responses: {
        ...errors,
        200: {
          description: "Selected day staff link",
          content: json(staffLinkResultSchema),
        },
        503: { ...errors[409], description: "Staff links unavailable" },
      },
    }),
    async (c) => {
      const { id: bookingId, eventDayId } = c.req.valid("param");
      const result = await manageStaffLink(
        c.get("db"),
        { organizerId: c.get("organizer").id, bookingId },
        eventDayId,
        c.req.valid("json").action,
      );

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
}
