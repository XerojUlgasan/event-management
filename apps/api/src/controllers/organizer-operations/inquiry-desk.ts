import { inquiryAgreedScopeSchema } from "@event-management/contracts/inquiry-workflow";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  inquiryAttentionSchema,
  inquiryCatalogItemSchema,
  inquiryCatalogKindSchema,
  inquiryCatalogPreviewSchema,
  inquiryCountsSchema,
  inquiryFilterSchema,
  organizerConversationInboxSchema,
} from "@event-management/contracts/inquiry-desk";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { listConversationInbox } from "../../services/inquiries/conversation-inbox.js";
import { bodyLimit } from "hono/body-limit";
import { SMALL_JSON_BODY_LIMIT_BYTES } from "../../constants/http.js";
import {
  clearInquiryWait,
  getInquiryDeskDetail,
  listInquiryCatalog,
  listInquiryDesk,
} from "../../services/inquiries/inquiry-desk.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { paginationQuerySchema } from "../../utils/pagination.js";
import { body, errors, json } from "../booking-requests/http.js";
import { bookingSchema } from "../booking-requests/schemas.js";

const id = z.object({ id: z.uuid() });

const tags = ["Organizer operations"];

const scope = (organizer: HonoEnv["Variables"]["organizer"]) => ({
  organizerId: organizer.id,
  storefrontOnly: organizer.inquiryOnly ?? false,
});

export function registerInquiryDeskRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizer-operations/conversation-inbox",
      tags,
      request: {
        query: paginationQuerySchema.extend({
          filter: inquiryFilterSchema.default("all_open"),
        }),
      },
      responses: {
        ...errors,
        200: {
          content: json(organizerConversationInboxSchema),
          description: "Organizer conversation inbox",
        },
      },
    }),
    async (c) =>
      c.json(
        await listConversationInbox(
          c.get("db"),
          scope(c.get("organizer")),
          c.req.valid("query"),
        ),
        200,
      ),
  );

  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizer-operations/inquiries",
      tags,
      request: {
        query: paginationQuerySchema.extend({
          filter: inquiryFilterSchema.default("all_open"),
        }),
      },
      responses: {
        ...errors,
        200: {
          content: json(
            z.object({
              bookingRequests: z.array(
                bookingSchema.extend({ attention: inquiryAttentionSchema }),
              ),
              nextCursor: z.string().nullable(),
              counts: inquiryCountsSchema,
            }),
          ),
          description: "Organizer inquiries",
        },
      },
    }),
    async (c) =>
      c.json(
        await listInquiryDesk(
          c.get("db"),
          scope(c.get("organizer")),
          c.req.valid("query"),
        ),
        200,
      ),
  );

  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizer-operations/inquiries/{id}",
      tags,
      request: { params: id },
      responses: {
        ...errors,
        200: {
          content: json(
            z.object({
              bookingRequest: bookingSchema,
              catalogPreview: inquiryCatalogPreviewSchema,
              agreedScope: inquiryAgreedScopeSchema.nullable(),
              conversationId: z.uuid().nullable(),
              attention: inquiryAttentionSchema,
            }),
          ),
          description: "Organizer inquiry",
        },
      },
    }),
    async (c) => {
      const result = await getInquiryDeskDetail(
        c.get("db"),
        scope(c.get("organizer")),
        c.req.valid("param").id,
      );

      return result
        ? c.json(result, 200)
        : jsonError(c, "Inquiry not found", 404);
    },
  );

  routes.openapi(
    createRoute({
      method: "post",
      path: "/organizer-operations/inquiries/{id}/clear-wait",
      middleware: [bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES })],
      tags,
      request: {
        params: id,
        body: body(z.strictObject({ waitingMessageId: z.uuid() })),
      },
      responses: { ...errors, 204: { description: "Waiting marker cleared" } },
    }),
    async (c) => {
      const result = await clearInquiryWait(
        c.get("db"),
        scope(c.get("organizer")),
        c.req.valid("param").id,
        c.req.valid("json").waitingMessageId,
      );

      if (result === "not-found") return jsonError(c, "Inquiry not found", 404);

      if (result === "terminal")
        return jsonError(c, "This inquiry is no longer open", 409);

      if (result === "conflict")
        return jsonError(c, "The waiting question changed", 409);

      return c.body(null, 204);
    },
  );

  routes.openapi(
    createRoute({
      method: "get",
      path: "/organizer-operations/inquiries/{id}/catalog",
      tags,
      request: {
        params: id,
        query: paginationQuerySchema.extend({
          kind: inquiryCatalogKindSchema,
          q: z.string().trim().max(MAX_CATALOG_SEARCH_LENGTH).optional(),
        }),
      },
      responses: {
        ...errors,
        200: {
          content: json(
            z.object({
              items: z.array(inquiryCatalogItemSchema),
              nextCursor: z.string().nullable(),
            }),
          ),
          description: "Available listings from this organizer",
        },
      },
    }),
    async (c) => {
      const result = await listInquiryCatalog(
        c.get("db"),
        scope(c.get("organizer")),
        c.req.valid("param").id,
        c.req.valid("query"),
      );

      return result
        ? c.json(result, 200)
        : jsonError(c, "Inquiry not found", 404);
    },
  );
}
