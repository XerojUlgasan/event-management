import {
  eventPreparationSchema,
  preparationActionSchema,
} from "@event-management/contracts/event-preparation";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import {
  getEventPreparation,
  saveEventPreparation,
} from "../../services/booking-requests/event-preparation.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { body, errors, json } from "../booking-requests/http.js";
import { idParams } from "../booking-requests/schemas.js";
import { requireOrganizerManagement } from "./access.js";

const route = {
  path: "/organizer-operations/inquiries/{id}/preparation",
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
}
