import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  confirmationStateSchema,
  confirmInquirySchema,
} from "@event-management/contracts/inquiry-confirmation";
import {
  confirmInquiry,
  getInquiryConfirmation,
} from "../../services/organizers/inquiry-confirmation.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { idParams } from "../booking-requests/schemas.js";
import { errors, body, json } from "../booking-requests/http.js";
import { organizerConflictResponse } from "./venue-conflict.js";

const path = "/organizer-operations/inquiries/{id}/confirmation";

const tags = ["Organizer operations"];

const responses = {
  ...errors,
  409: organizerConflictResponse,
  200: {
    content: json(confirmationStateSchema),
    description: "Private booking review and confirmed event handoff",
  },
};

function viewer(c: Context<HonoEnv>, bookingId: string) {
  c.header("Cache-Control", "private, no-store");

  return {
    bookingId,
    organizerId: c.get("organizer").id,
    actorId: c.get("session").user.id,
    inquiryOnly: !!c.get("organizer").inquiryOnly,
  };
}

export function registerInquiryConfirmationRoutes(
  routes: OpenAPIHono<HonoEnv>,
) {
  routes.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      responses,
      request: { params: idParams },
    }),
    async (c) => {
      const result = await getInquiryConfirmation(
        c.get("db"),
        viewer(c, c.req.valid("param").id),
      );

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      responses,
      request: { params: idParams, body: body(confirmInquirySchema) },
    }),
    async (c) => {
      const result = await confirmInquiry(
        c.get("db"),
        viewer(c, c.req.valid("param").id),
        c.req.valid("json"),
      );

      if ("venueConflict" in result)
        return c.json(
          { error: result.message, venueConflict: result.venueConflict },
          409,
        );

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
}
