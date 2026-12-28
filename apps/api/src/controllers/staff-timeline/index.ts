import {
  staffTimelineActivitySchema,
  staffTimelineCompletionSchema,
  staffTimelineSchema,
} from "@event-management/contracts/event-preparation";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import {
  readStaffTimeline,
  saveStaffTimelineCompletion,
} from "../../services/booking-requests/staff-timeline.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { body, errors, json } from "../booking-requests/http.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return jsonError(c, "Invalid completion request", 400);
  },
});

routes.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();

  console.error("staff-timeline", { outcome: "failed" });

  return jsonError(c, "Unable to complete the request", 500);
});

const timeline = { path: "/staff-timeline", tags: ["Staff timeline"] };

routes.openapi(
  createRoute({
    ...timeline,
    method: "get",
    responses: {
      200: {
        description: "Shared day timeline",
        content: json(staffTimelineSchema),
      },
      404: errors[404],
    },
  }),
  async (c) => {
    const result = await readStaffTimeline(
      c.get("db"),
      c.req.header("authorization"),
    );

    return "message" in result
      ? jsonError(c, result.message, result.status)
      : c.json(result, 200);
  },
);

routes.openapi(
  createRoute({
    ...timeline,
    method: "post",
    middleware: [bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES })],
    request: { body: body(staffTimelineCompletionSchema) },
    responses: {
      200: {
        description: "Saved completion",
        content: json(staffTimelineActivitySchema),
      },
      400: errors[400],
      403: errors[403],
      404: errors[404],
      409: errors[409],
    },
  }),
  async (c) => {
    const result = await saveStaffTimelineCompletion(
      c.get("db"),
      c.req.header("authorization"),
      c.req.valid("json"),
    );

    if ("code" in result)
      return c.json({ error: result.message, code: result.code }, 403);

    return "message" in result
      ? jsonError(c, result.message, result.status)
      : c.json(result, 200);
  },
);

export default routes;
