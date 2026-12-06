import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import {
  requireOrganizerAdmin,
  requireOrganizerInquiryMember,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { listStarterPaymentsData } from "../../data/organizer-subscriptions/list-starter-payments.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { getBookingRequestService } from "../../services/booking-requests/get-booking-request.js";
import { listAdminBookingRequestsPageService } from "../../services/booking-requests/list-admin-booking-requests-page.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
import { listAdminConversationsService } from "../../services/messages/list-admin-conversations.js";
import { sendAdminMessageService } from "../../services/messages/send-admin-message.js";
import { updateConversationAiService } from "../../services/messages/update-conversation-ai.js";
import { body, errors, json } from "../booking-requests/http.js";
import { bookingSchema } from "../booking-requests/schemas.js";
import {
  adminMessageResultSchema,
  conversationAiSchema,
  conversationsSchema,
  messageBodySchema,
  threadSchema,
  updateConversationAiSchema,
} from "../messages/schemas.js";
import {
  getOrganizerQuotationService,
  listOrganizerQuotationsService,
  listOrganizerScheduleService,
} from "../../services/booking-requests/list-organizer-operations.js";
import { quotationSchema } from "../quotations/schemas.js";

import {
  readOrganizerSubscription,
  startOrganizerCheckout,
} from "../../services/organizer-subscriptions/checkout.js";
import { isXenditCheckoutConfigured } from "../../services/organizer-subscriptions/xendit.js";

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

routes.use("/organizer-operations/*", requireSession);

for (const path of [
  "inquiries",
  "inquiries/*",
  "conversations",
  "conversations/*",
])
  routes.use(`/organizer-operations/${path}`, requireOrganizerInquiryMember);

for (const path of [
  "quotations",
  "quotations/*",
  "schedule",
  "subscription",
  "subscription/*",
])
  routes.use(`/organizer-operations/${path}`, requireOrganizerAdmin);

routes.post(
  "/organizer-operations/conversations/:id/messages",
  bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
);

routes.patch(
  "/organizer-operations/conversations/:id/ai",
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
        viewer: {
          organizerId: c.get("organizer").id,
          storefrontOnly: c.get("organizer").inquiryOnly || undefined,
        },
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
      c.get("organizer").inquiryOnly,
    );

    if (!bookingRequest) return jsonError(c, "Inquiry not found", 404);

    const conversation = await db
      .selectFrom("conversations")
      .select("id")
      .where("organizer_id", "=", organizerId)
      .where("booking_request_id", "=", bookingId)
      .where("customer_id", "=", bookingRequest.customerId)
      .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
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
        {
          organizerId: c.get("organizer").id,
          storefrontOnly: c.get("organizer").inquiryOnly || undefined,
        },
        cursor,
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
      c.get("organizer").inquiryOnly,
    );

    if (!conversation || conversation.is_organizer_assistant)
      return jsonError(c, "Conversation not found", 404);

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
      c.get("organizer").inquiryOnly,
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
    method: "patch",
    path: "/organizer-operations/conversations/{id}/ai",
    tags: ["Organizer operations"],
    summary: "Enable or disable AI replies in a shared conversation",
    request: { params: id, body: body(updateConversationAiSchema) },
    responses: {
      ...errors,
      200: success(conversationAiSchema, "AI preference saved"),
    },
  }),
  async (c) => {
    const organizer = c.get("organizer");

    if (organizer.inquiryOnly)
      return jsonError(c, "Organizer admin access required", 403);

    const { aiEnabled, expectedAiVersion } = c.req.valid("json");
    const result = await updateConversationAiService(
      c.get("db"),
      c.req.valid("param").id,
      aiEnabled,
      expectedAiVersion,
      { id: organizer.id, adminId: c.get("session").user.id },
    );

    if (result.kind === "error")
      return jsonError(c, result.error, result.status);

    return c.json(
      {
        aiEnabled: result.aiEnabled,
        aiVersion: result.aiVersion,
        aiHandoff: result.aiHandoff,
      },
      200,
    );
  },
);

const quotationSummarySchema = z.object({
  id: z.uuid(),
  inquiryId: z.uuid(),
  eventType: z.string().nullable(),
  contactName: z.string().nullable(),
  version: z.number(),
  status: z.string(),
  amountMinor: z.number(),
  currency: z.string(),
  sentAt: z.iso.datetime().nullable(),
});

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
          quotations: z.array(quotationSummarySchema),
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
    path: "/organizer-operations/quotations/{id}",
    tags: ["Organizer operations"],
    request: { params: id },
    responses: {
      ...errors,
      200: success(
        quotationSummarySchema.extend({
          baseAmountMinor: quotationSchema.shape.baseAmountMinor,
          conversationId: z.uuid().nullable(),
          previousVersion: quotationSchema.shape.version.nullable(),
          revisionReason: quotationSchema.shape.revisionReason,
          supersededAt: z.iso.datetime().nullable(),
          items: z.array(
            z.object({
              id: z.uuid(),
              description: z.string(),
              direction: z.enum(["add", "deduct"]),
              amountMinor: z.number().int().nullable(),
            }),
          ),
        }),
        "Saved organizer quotation version",
      ),
    },
  }),
  async (c) => {
    const quotation = await getOrganizerQuotationService(
      c.get("db"),
      c.get("organizer").id,
      c.req.valid("param").id,
    );

    if (!quotation) return jsonError(c, "Quotation not found", 404);

    return c.json(quotation, 200);
  },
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

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/subscription",
    tags: ["Organizer operations"],
    responses: {
      ...errors,
      200: success(
        z.object({
          planCode: z.string().nullable(),
          expiresAt: z.iso.datetime().nullable(),
          active: z.boolean(),
        }),
        "Organizer subscription status",
      ),
    },
  }),
  async (c) =>
    c.json(
      await readOrganizerSubscription(c.get("db"), c.get("organizer").id),
      200,
    ),
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/organizer-operations/subscription/checkout",
    tags: ["Organizer operations"],
    responses: {
      ...errors,
      200: success(
        z.object({
          paymentId: z.uuid(),
          checkoutUrl: z.url(),
          expiresAt: z.iso.datetime(),
        }),
        "Starter hosted checkout",
      ),
      503: { ...errors[409], description: "Checkout temporarily unavailable" },
    },
  }),
  async (c) => {
    if (!isXenditCheckoutConfigured())
      return jsonError(c, "Checkout is temporarily unavailable", 503);

    try {
      const checkout = await startOrganizerCheckout(
        c.get("db"),
        c.get("organizer").id,
      );

      if (!checkout)
        return jsonError(
          c,
          "Checkout is being processed. Try again shortly.",
          409,
        );

      return c.json(checkout, 200);
    } catch {
      console.error("Organizer subscription checkout failed");

      return jsonError(c, "Checkout is temporarily unavailable", 503);
    }
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/subscription/payments",
    tags: ["Organizer operations"],
    request: { headers: z.object({ "x-organizer-slug": slug }) },
    responses: {
      ...errors,
      200: success(
        z.object({
          payments: z.array(
            z.object({
              createdAt: z.iso.datetime(),
              amountMinor: z.int(),
              currency: z.string(),
              status: z.string(),
            }),
          ),
        }),
        "Recent saved Starter payment attempts, newest first",
      ),
    },
  }),
  async (c) => {
    const payments = await listStarterPaymentsData(
      c.get("db"),
      c.get("organizer").id,
    );

    c.header("Cache-Control", "private, no-store");

    return c.json(
      {
        payments: payments.map((payment) => ({
          ...payment,
          createdAt: payment.createdAt.toISOString(),
        })),
      },
      200,
    );
  },
);

export default routes;
