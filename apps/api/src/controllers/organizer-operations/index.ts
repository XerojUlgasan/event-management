import { registerInquiryConfirmationRoutes } from "./inquiry-confirmation.js";
import {
  organizerEventDaySchema,
  organizerWeekSchema,
  overviewAttentionSchema,
  overviewQuery,
  overviewSchema,
} from "@event-management/contracts/organizer-overview";
import {
  getOrganizerWeek,
  getOverviewAttention,
} from "../../services/organizers/overview-today.js";
import { getOrganizerOverview } from "../../services/organizers/overview.js";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import {
  inquiryBodyLimit,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import {
  requireOrganizerAdmin,
  requireOrganizerInquiryMember,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { listStarterPaymentsData } from "../../data/organizer-subscriptions/list-starter-payments.js";
import { findConversationData } from "../../data/messages/find-conversation.js";
import { InquiryMessageError } from "../../data/messages/create-message.js";
import { getConversationThreadService } from "../../services/messages/get-conversation-thread.js";
import { listAdminConversationsService } from "../../services/messages/list-admin-conversations.js";
import { sendAdminMessageService } from "../../services/messages/send-admin-message.js";
import { body, errors, json } from "../booking-requests/http.js";
import {
  adminMessageResultSchema,
  conversationsSchema,
  threadSchema,
} from "../messages/schemas.js";
import {
  getOrganizerQuotationService,
  listOrganizerQuotationsService,
} from "../../services/booking-requests/list-organizer-quotations.js";
import { listOrganizerScheduleService } from "../../services/booking-requests/list-organizer-operations.js";
import { registerInquiryQuotationRoutes } from "./inquiry-quotations.js";
import { requireOrganizerManagement } from "./access.js";
import { registerInquiryDeskRoutes } from "./inquiry-desk.js";
import { registerEventPreparationRoutes } from "./event-preparation.js";
import { organizerReplyBodySchema } from "../messages/inquiry-reply.js";
import { registerInquiryWorkflowRoutes } from "./inquiry-workflow.js";
import { bookingQuotationSchema } from "@event-management/contracts/quotations";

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
  "conversation-inbox",
  "conversations",
  "conversations/*",
  "quotations",
  "quotations/*",
])
  routes.use(`/organizer-operations/${path}`, requireOrganizerInquiryMember);

for (const path of [
  "overview",
  "overview/*",
  "schedule",
  "subscription",
  "subscription/*",
])
  routes.use(`/organizer-operations/${path}`, requireOrganizerAdmin);

routes.post(
  "/organizer-operations/conversations/:id/messages",
  bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
);

registerInquiryDeskRoutes(routes);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/overview/week",
    tags: ["Organizer operations"],
    responses: {
      ...errors,
      200: success(organizerWeekSchema, "Weekly schedule and monthly totals"),
    },
  }),
  async (c) => {
    c.header("Cache-Control", "private, no-store");

    return c.json(
      await getOrganizerWeek(c.get("db"), c.get("organizer").id),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/overview/attention",
    tags: ["Organizer operations"],
    responses: {
      ...errors,
      200: success(overviewAttentionSchema, "Actionable inquiries"),
    },
  }),
  async (c) => {
    c.header("Cache-Control", "private, no-store");

    return c.json(
      await getOverviewAttention(c.get("db"), c.get("organizer").id),
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/overview",
    tags: ["Organizer operations"],
    request: { query: overviewQuery },
    responses: {
      ...errors,
      200: success(overviewSchema, "Organizer overview"),
    },
  }),
  async (c) =>
    c.json(
      await getOrganizerOverview(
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
      body: body(organizerReplyBodySchema),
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
      input,
    ).catch((error: unknown) => {
      if (
        error instanceof InquiryMessageError ||
        (error instanceof Error && error.message === "Message request conflict")
      )
        return { kind: "conflict", message: error.message } as const;

      throw error;
    });

    if (result.kind === "conflict") return jsonError(c, result.message, 409);

    if (result.kind === "not-found")
      return jsonError(c, "Conversation not found", 404);

    return c.json({ message: result.message }, 201);
  },
);

const quotationSummarySchema = z.object({
  dayCount: z.int().positive(),
  id: z.uuid(),
  inquiryId: z.uuid(),
  eventDayId: z.uuid(),
  eventDate: z.iso.date(),
  eventType: z.string().nullable(),
  contactName: z.string().nullable(),
  version: z.number(),
  status: bookingQuotationSchema.shape.status,
  amountMinor: z.number(),
  currency: z.string(),
  sentAt: z.iso.datetime().nullable(),
  expiredAt: bookingQuotationSchema.shape.expiredAt,
});

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizer-operations/quotations",
    middleware: [requireOrganizerManagement],
    tags: ["Organizer operations"],
    request: { query: paginationQuerySchema },
    responses: {
      ...errors,
      200: success(
        z.object({
          quotations: z.array(
            quotationSummarySchema.extend({
              displayExpiresAt: bookingQuotationSchema.shape.expiresAt,
            }),
          ),
          totalBookings: z.int().nonnegative(),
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
    middleware: [requireOrganizerManagement],
    tags: ["Organizer operations"],
    request: { params: id },
    responses: {
      ...errors,
      200: success(
        quotationSummarySchema.extend({
          conversationId: z.uuid().nullable(),
          previousVersion: bookingQuotationSchema.shape.version.nullable(),
          supersededAt: z.iso.datetime().nullable(),
          expiredAt: bookingQuotationSchema.shape.expiredAt,
          expiresAt: bookingQuotationSchema.shape.expiresAt,
          customerResponse: bookingQuotationSchema.shape.customerResponse,
          withdrawnAt: bookingQuotationSchema.shape.withdrawnAt,
          downPaymentMinor: bookingQuotationSchema.shape.downPaymentMinor,
          payment: bookingQuotationSchema.shape.payment,
          days: bookingQuotationSchema.shape.days,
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
          eventDays: z.array(organizerEventDaySchema),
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

routes.use("/organizer-operations/inquiries/:id/*", (c, next) =>
  bodyLimit({ maxSize: inquiryBodyLimit(c.req.path) })(c, next),
);
registerInquiryQuotationRoutes(routes);
registerInquiryWorkflowRoutes(routes);

registerInquiryConfirmationRoutes(routes);
registerEventPreparationRoutes(routes);

export default routes;
