import {
  inquiryWorkflowSchema,
  saveInquiryWorkflowSchema,
} from "@event-management/contracts/inquiry-workflow";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import {
  getInquiryWorkflow,
  saveInquiryWorkflow,
} from "../../services/booking-requests/inquiry-workflow.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { body, errors, json } from "../booking-requests/http.js";

const path = "/organizer-operations/inquiries/{id}/workflow";

const params = z.object({ id: z.uuid() });

const tags = ["Organizer operations"];

const responses = {
  ...errors,
  200: {
    description: "Private inquiry workflow and staff history",
    content: json(inquiryWorkflowSchema),
  },
};

export function registerInquiryWorkflowRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.post(
    path.replace("{id}", ":id"),
    bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
  );

  routes.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      responses,
      request: {
        params,
        query: z.object({
          before: z.coerce
            .number()
            .int()
            .positive()
            .max(2_147_483_647)
            .optional(),
        }),
      },
    }),
    async (c) => {
      const organizer = c.get("organizer");
      const result = await getInquiryWorkflow(
        c.get("db"),
        {
          organizerId: organizer.id,
          bookingId: c.req.valid("param").id,
          storefrontOnly: organizer.inquiryOnly ?? false,
        },
        c.req.valid("query").before,
      );

      if ("error" in result) return jsonError(c, result.error, result.status);

      c.header("Cache-Control", "private, no-store");

      return c.json(result, 200);
    },
  );

  routes.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      responses,
      request: { params, body: body(saveInquiryWorkflowSchema) },
    }),
    async (c) => {
      const organizer = c.get("organizer");
      const result = await saveInquiryWorkflow(
        c.get("db"),
        {
          organizerId: organizer.id,
          bookingId: c.req.valid("param").id,
          storefrontOnly: organizer.inquiryOnly ?? false,
        },
        c.get("session").user.id,
        c.req.valid("json"),
      );

      if ("error" in result) return jsonError(c, result.error, result.status);

      c.header("Cache-Control", "private, no-store");

      return c.json(result, 200);
    },
  );
}
