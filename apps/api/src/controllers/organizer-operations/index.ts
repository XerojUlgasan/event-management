import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import {
  BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import {
  requireOrganizerAdmin,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { createStorefrontInquiryService } from "../../services/booking-requests/create-storefront-inquiry.js";
import { getBookingRequestService } from "../../services/booking-requests/get-booking-request.js";
import { listAdminBookingRequestsPageService } from "../../services/booking-requests/list-admin-booking-requests-page.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
import { listAdminConversationsService } from "../../services/messages/list-admin-conversations.js";
import { sendAdminMessageService } from "../../services/messages/send-admin-message.js";
import { body, errors, json } from "../booking-requests/http.js";
import {
  bookingSchema,
  createSchema,
  requestedDateSchema,
} from "../booking-requests/schemas.js";
import {
  adminMessageResultSchema,
  conversationsSchema,
  messageBodySchema,
  threadSchema,
} from "../messages/schemas.js";
import {
  listOrganizerQuotationsService,
  listOrganizerScheduleService,
} from "../../services/booking-requests/list-organizer-operations.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return jsonError(
        c,
        result.error.issues.map(({ message }) => message).join(". "),
        400,
      );
  },
});

routes.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();

  console.error("organizer-operations", { outcome: "failed" });

  return jsonError(c, "Unable to complete the request", 500);
});

const customerOnly = createMiddleware<HonoEnv>(async (c, next) => {
  if (c.get("session").user.role !== "customer")
    return jsonError(c, "Customer access required", 403);

  await next();
});

const slug = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const id = z.object({ id: z.uuid() });

const success = <T extends z.ZodType>(schema: T, description: string) => ({
  content: json(schema),
  description,
});

const inquiryPath = "/organizers/{slug}/inquiries";

routes.post(
  "/organizers/:slug/inquiries",
  requireSession,
  customerOnly,
  bodyLimit({ maxSize: BOOKING_CREATE_JSON_BODY_LIMIT_BYTES }),
);

routes.openapi(
  createRoute({
    method: "post",
    path: inquiryPath,
    tags: ["Organizer operations"],
    request: {
      params: z.object({ slug }),
      body: body(
        z.strictObject({
          eventType: createSchema.shape.eventType,
          timeZone: createSchema.shape.timeZone,
          contactName: createSchema.shape.contactName,
          phoneNumber: createSchema.shape.phoneNumber,
          date: requestedDateSchema,
          details: z.string().trim().min(1).max(MAX_SPECIAL_REQUESTS_LENGTH),
          requestId: z.uuid(),
          listing: z
            .strictObject({
              collection: z.enum([
                "packages",
                "services",
                "venues",
                "showcases",
              ]),
              slug,
            })
            .optional(),
        }),
      ),
    },
    responses: {
      ...errors,
      201: success(
        z.object({ inquiryId: z.uuid(), conversationId: z.uuid() }),
        "Inquiry submitted",
      ),
    },
  }),
  async (c) => {
    const result = await createStorefrontInquiryService(
      c.get("db"),
      c.req.valid("param").slug,
      c.get("session").user.id,
      c.req.valid("json"),
    );

    if ("message" in result) return jsonError(c, result.message, result.status);

    return c.json(result, 201);
  },
);

routes.use("/organizer-operations/*", requireSession, requireOrganizerAdmin);
routes.post(
  "/organizer-operations/conversations/:id/messages",
  bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/inquiries",
    tags: ["Organizer operations"],
    request: { query: paginationQuerySchema },
    responses: {
      ...errors,
      200: success(
        z.object({
          bookingRequests: z.array(bookingSchema),
          nextCursor: z.string().nullable(),
        }),
        "Organizer inquiries",
      ),
    },
  }),
  async (c) =>
    c.json(
      await listAdminBookingRequestsPageService(c.get("db"), {
        ...c.req.valid("query"),
        organizerId: c.get("organizer").id,
      }),
      200,
    ),
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/inquiries/{id}",
    tags: ["Organizer operations"],
    request: { params: id },
    responses: {
      ...errors,
      200: success(
        z.object({
          bookingRequest: bookingSchema,
          conversationId: z.uuid().nullable(),
        }),
        "Organizer inquiry",
      ),
    },
  }),
  async (c) => {
    const db = c.get("db");
    const organizerId = c.get("organizer").id;
    const bookingId = c.req.valid("param").id;
    const bookingRequest = await getBookingRequestService(
      db,
      bookingId,
      undefined,
      organizerId,
    );

    if (!bookingRequest) return jsonError(c, "Inquiry not found", 404);

    const conversation = await db
      .selectFrom("conversations")
      .select("id")
      .where("organizer_id", "=", organizerId)
      .where("booking_request_id", "=", bookingId)
      .executeTakeFirst();

    return c.json(
      { bookingRequest, conversationId: conversation?.id ?? null },
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/conversations",
    tags: ["Organizer operations"],
    request: { query: paginationQuerySchema },
    responses: {
      ...errors,
      200: success(conversationsSchema, "Organizer conversations"),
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
        c.get("organizer").id,
      ),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/conversations/{id}",
    tags: ["Organizer operations"],
    request: { params: id, query: paginationQuerySchema },
    responses: {
      ...errors,
      200: success(threadSchema, "Organizer conversation"),
    },
  }),
  async (c) => {
    const db = c.get("db");
    const conversation = await findConversationData(
      db,
      c.req.valid("param").id,
      c.get("organizer").id,
    );

    if (!conversation) return jsonError(c, "Conversation not found", 404);

    const { limit, cursor } = c.req.valid("query");

    return c.json(
      await getConversationThreadService(
        db,
        conversation,
        "admin",
        limit,
        cursor,
      ),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/organizer-operations/conversations/{id}/messages",
    tags: ["Organizer operations"],
    request: {
      params: id,
      body: body(messageBodySchema.omit({ conversationId: true }).strict()),
    },
    responses: {
      ...errors,
      201: success(adminMessageResultSchema, "Reply submitted"),
    },
  }),
  async (c) => {
    const input = c.req.valid("json");

    const result = await sendAdminMessageService(
      c.get("db"),
      c.req.valid("param").id,
      c.get("session").user.id,
      input.body,
      input.requestId,
      [],
      c.req.raw.signal,
      c.get("organizer").id,
    ).catch((error: unknown) => {
      if (
        error instanceof Error &&
        error.message === "Message request conflict"
      )
        return { kind: "conflict" } as const;

      throw error;
    });

    if (result.kind === "conflict")
      return jsonError(c, "Message request conflict", 409);

    if (result.kind === "not-found")
      return jsonError(c, "Conversation not found", 404);

    if (result.kind === "expired")
      return jsonError(c, "Conversation is unavailable", 409);

    const { message, aiEnabled, aiVersion, aiHandoff } = result;

    return c.json({ message, aiEnabled, aiVersion, aiHandoff }, 201);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/quotations",
    tags: ["Organizer operations"],
    request: { query: paginationQuerySchema },
    responses: {
      ...errors,
      200: success(
        z.object({
          quotations: z.array(
            z.object({
              id: z.uuid(),
              inquiryId: z.uuid(),
              eventType: z.string().nullable(),
              contactName: z.string().nullable(),
              version: z.number(),
              status: z.string(),
              amountMinor: z.number(),
              currency: z.string(),
            }),
          ),
          nextCursor: z.string().nullable(),
        }),
        "Organizer quotations",
      ),
    },
  }),
  async (c) =>
    c.json(
      await listOrganizerQuotationsService(
        c.get("db"),
        c.get("organizer").id,
        c.req.valid("query"),
      ),
      200,
    ),
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/schedule",
    tags: ["Organizer operations"],
    request: {
      query: z.object({
        month: z.iso
          .date()
          .refine((date) => !date.startsWith("0000-") && date.endsWith("-01")),
      }),
    },
    responses: {
      ...errors,
      200: success(
        z.object({
          eventDays: z.array(
            z.object({
              id: z.uuid(),
              inquiryId: z.uuid(),
              day: z.string(),
              startsAt: z.string(),
              endsAt: z.string(),
              timeZone: z.string().nullable(),
              eventType: z.string().nullable(),
              contactName: z.string().nullable(),
              status: z.string(),
            }),
          ),
        }),
        "Organizer event days",
      ),
    },
  }),
  async (c) =>
    c.json(
      {
        eventDays: await listOrganizerScheduleService(
          c.get("db"),
          c.get("organizer").id,
          c.req.valid("query").month,
        ),
      },
      200,
    ),
);

export default routes;
