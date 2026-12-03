import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import {
  BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import { requireSession } from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { jsonError } from "../../utils/service-result.js";
import { organizerWorkspaces } from "../../data/organizers/organizers.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { createMessageData } from "../../data/messages/create-message.js";
import { getBookingRequestService } from "../../services/booking-requests/get-booking-request.js";
import { listAdminConversationsService } from "../../services/messages/list-admin-conversations.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
import { messageDto } from "../../services/messages/message-response.js";
import {
  getOrganizerCatalog,
  listOrganizerDirectory,
} from "../../services/organizers/catalog.js";
import { createOrganizerInquiry } from "../../services/organizers/create-inquiry.js";
import { body, errors, json } from "../booking-requests/http.js";
import { bookingSchema } from "../booking-requests/schemas.js";
import {
  adminConversationsPageSchema,
  adminMessageResultSchema,
  threadSchema,
} from "../messages/schemas.js";
import {
  catalogItemSchema,
  inquirySchema,
  organizerSchema,
  replySchema,
  resourceParams,
  slugParams,
  workspaceSchema,
} from "./schemas.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return jsonError(
        c,
        result.error.issues.map((issue) => issue.message).join("; "),
        400,
      );
  },
});

routes.onError((error, c) => {
  if (error instanceof HTTPException)
    return jsonError(c, error.message, error.status);

  console.error("organizer routes", { outcome: "failed" });

  return jsonError(c, "Unable to complete organizer request", 500);
});

const requireOrganizerAdmin = createMiddleware<HonoEnv>(async (c, next) => {
  const workspace = await organizerWorkspaces(
    c.get("db"),
    c.get("session").user.id,
  )
    .where("o.slug", "=", c.req.param("slug") ?? "")
    .executeTakeFirst();

  if (!workspace) return jsonError(c, "Organizer workspace not found", 404);

  c.set("organizerId", workspace.id);
  await next();
});

routes.use(
  "/organizers/:slug/inquiries",
  requireSession,
  bodyLimit({
    maxSize: BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  }),
);
routes.use("/organizer-workspaces", requireSession);
routes.use(
  "/organizer-workspaces/:slug/*",
  requireSession,
  requireOrganizerAdmin,
);
routes.use(
  "/organizer-workspaces/:slug/conversations/:id/messages",
  bodyLimit({
    maxSize: SMALL_JSON_BODY_LIMIT_BYTES,
  }),
);

const tags = ["Organizers"];

const response = <T extends z.ZodType>(schema: T, description: string) => ({
  content: json(schema),
  description,
});

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-directory",
    tags,
    responses: {
      200: response(
        z.object({ organizers: z.array(organizerSchema) }),
        "Organizer directory",
      ),
    },
  }),
  async (c) => c.json(await listOrganizerDirectory(c.get("db")), 200),
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizers/{slug}/catalog",
    tags,
    request: { params: slugParams },
    responses: {
      200: response(
        z.object({
          organizer: organizerSchema,
          items: z.array(catalogItemSchema),
        }),
        "Organizer and published listings",
      ),
      400: errors[400],
      404: errors[404],
    },
  }),
  async (c) => {
    const catalog = await getOrganizerCatalog(
      c.get("db"),
      c.req.valid("param").slug,
    );

    return catalog
      ? c.json(catalog, 200)
      : jsonError(c, "Organizer not found", 404);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/organizers/{slug}/inquiries",
    tags,
    request: { params: slugParams, body: body(inquirySchema) },
    responses: {
      201: response(
        z.object({
          inquiryId: z.string().uuid(),
          conversationId: z.string().uuid(),
        }),
        "Inquiry submitted",
      ),
      ...errors,
    },
  }),
  async (c) => {
    const user = c.get("session").user;

    if (user.role !== "customer")
      return jsonError(c, "Customer access required", 403);

    const inquiry = await createOrganizerInquiry(
      c.get("db"),
      c.req.valid("param").slug,
      user.id,
      c.req.valid("json"),
    );

    return "message" in inquiry
      ? jsonError(c, inquiry.message, inquiry.status)
      : c.json(inquiry, 201);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-workspaces",
    tags,
    responses: {
      200: response(
        z.object({ organizers: z.array(workspaceSchema) }),
        "Organizer memberships",
      ),
      401: errors[401],
      403: errors[403],
    },
  }),
  async (c) => {
    const user = c.get("session").user;
    const organizers = await organizerWorkspaces(c.get("db"), user.id)
      .orderBy("o.name")
      .orderBy("o.slug")
      .execute();

    if (!organizers.length && user.role !== "admin")
      return jsonError(c, "Organizer admin access required", 403);

    return c.json({ organizers }, 200);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-workspaces/{slug}/conversations",
    tags,
    request: { params: slugParams, query: paginationQuerySchema },
    responses: {
      200: response(adminConversationsPageSchema, "Organizer conversations"),
      ...errors,
    },
  }),
  async (c) => {
    const { limit, cursor } = c.req.valid("query");

    return c.json(
      await listAdminConversationsService(
        c.get("db"),
        limit,
        cursor,
        undefined,
        undefined,
        c.get("organizerId"),
      ),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-workspaces/{slug}/conversations/{id}",
    tags,
    request: { params: resourceParams, query: paginationQuerySchema },
    responses: {
      200: response(threadSchema, "Organizer conversation with messages"),
      ...errors,
    },
  }),
  async (c) => {
    const db = c.get("db");
    const { limit, cursor } = c.req.valid("query");
    const conversation = await findConversationData(
      db,
      c.req.valid("param").id,
      c.get("organizerId"),
    );

    return conversation
      ? c.json(
          await getConversationThreadService(
            db,
            conversation,
            "admin",
            limit,
            cursor,
          ),
          200,
        )
      : jsonError(c, "Conversation not found", 404);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/organizer-workspaces/{slug}/conversations/{id}/messages",
    tags,
    request: { params: resourceParams, body: body(replySchema) },
    responses: {
      201: response(adminMessageResultSchema, "Organizer reply sent"),
      ...errors,
    },
  }),
  async (c) => {
    const { id } = c.req.valid("param");
    const input = c.req.valid("json");

    try {
      const result = await createMessageData(
        c.get("db"),
        id,
        c.get("session").user.id,
        "admin",
        input.body,
        input.requestId,
        [],
        [],
        false,
        c.get("organizerId"),
      );

      if (!result) throw new Error("Message persistence failed");

      return c.json(
        {
          message: messageDto(result.message),
          aiEnabled: result.aiEnabled,
          aiVersion: result.aiVersion,
          aiHandoff: result.aiHandoff,
        },
        201,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "Message request conflict"
      )
        return jsonError(c, error.message, 409);

      if (error instanceof Error && error.message === "Conversation not found")
        return jsonError(c, error.message, 404);

      throw error;
    }
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-workspaces/{slug}/inquiries/{id}",
    tags,
    request: { params: resourceParams },
    responses: {
      200: response(
        z.object({ bookingRequest: bookingSchema }),
        "Organizer inquiry",
      ),
      ...errors,
    },
  }),
  async (c) => {
    const bookingRequest = await getBookingRequestService(
      c.get("db"),
      c.req.valid("param").id,
      undefined,
      c.get("organizerId"),
    );

    return bookingRequest
      ? c.json({ bookingRequest }, 200)
      : jsonError(c, "Inquiry not found", 404);
  },
);

export default routes;
