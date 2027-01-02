import { organizerConflictResponse, organizerError } from "./venue-conflict.js";
import {
  inquiryWorkflowSchema,
  useLatestDaySelectionVersionSchema,
} from "@event-management/contracts/inquiry-workflow";
import { useLatestDaySelectionVersion } from "../../services/booking-requests/inquiry-workflow.js";
import {
  getAdminBookingPackageHistoryRoute,
  getAdminBookingPackageHistoryRouteHandler,
} from "../booking-requests/get-booking-package-history.js";
import {
  updateBookingCustomPackageRoute,
  updateBookingCustomPackageRouteHandler,
} from "../booking-requests/update-booking-custom-package.js";
import {
  keepQuotationSchema,
  organizerQuotationComparisonSchema,
} from "@event-management/contracts/quotations";
import {
  getQuotationComparison,
  keepQuotation,
} from "../../services/quotations/review-quotation.js";
import { privateDraftSchema, saveDraftBody } from "../quotations/schemas.js";
import { saveInquiryQuotationDraft } from "../../services/quotations/save-inquiry-quotation-draft.js";
import { z } from "@hono/zod-openapi";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { saveCustomPackageService } from "../../services/booking-requests/save-custom-package.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";

import {
  saveResponses,
  saveSchema,
} from "../booking-requests/custom-package-schemas.js";
import {
  getAdminBookingPackageRoute,
  getAdminBookingPackageRouteHandler,
} from "../booking-requests/get-booking-package.js";
import { body, errors, json } from "../booking-requests/http.js";
import { idParams } from "../booking-requests/schemas.js";
import {
  listAdminQuotationsRoute,
  listAdminQuotationsRouteHandler,
} from "../quotations/list-quotations.js";
import {
  prepareQuotationRoute,
  prepareQuotationRouteHandler,
} from "../quotations/prepare-quotation.js";
import {
  sendQuotationRoute,
  sendQuotationRouteHandler,
} from "../quotations/send-quotation.js";

import { requireOrganizerManagement } from "./access.js";

const path = "/organizer-operations/inquiries/{id}" as const;

const authorizeInquiryQuote = createMiddleware<HonoEnv>(async (c, next) => {
  const organizer = c.get("organizer");
  const params = idParams.safeParse({ id: c.req.param("id") });

  if (!params.success) return jsonError(c, "Invalid inquiry ID", 400);

  const booking = await findBookingRequestData(
    c.get("db"),
    params.data.id,
    undefined,
    organizer.id,
  );

  if (!booking) return jsonError(c, "Inquiry not found", 404);

  await next();
});

const middleware = [requireOrganizerManagement, authorizeInquiryQuote];

const createProposal = createRoute({
  method: "post",
  path: "/organizer-operations/inquiries/{id}/custom-package",
  middleware,
  tags: ["Organizer operations"],
  request: {
    params: idParams,
    body: body(
      saveSchema
        .pick({
          name: true,
          maxGuests: true,
          price: true,
          expectedBookingUpdatedAt: true,
        })
        .extend({ eventDayId: z.uuid() }),
    ),
  },
  responses: saveResponses,
});

export function registerInquiryQuotationRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.openapi(
    createRoute({
      method: "post",
      path: path + "/use-latest-version",
      middleware,
      tags: ["Organizer operations"],
      request: {
        params: idParams,
        body: body(useLatestDaySelectionVersionSchema),
      },
      responses: {
        ...errors,
        409: organizerConflictResponse,
        200: {
          description: "Updated inquiry workflow",
          content: json(inquiryWorkflowSchema),
        },
      },
    }),
    async (c) => {
      const organizer = c.get("organizer");
      const outcome = await useLatestDaySelectionVersion(
        c.get("db"),
        {
          bookingId: c.req.valid("param").id,
          organizerId: organizer.id,
          storefrontOnly: organizer.inquiryOnly ?? false,
        },
        c.get("session").user.id,
        c.req.valid("json"),
      );

      if ("error" in outcome)
        return organizerError(
          c,
          outcome.error,
          outcome.status,
          "venueConflict" in outcome ? outcome.venueConflict : undefined,
        );

      c.header("Cache-Control", "private, no-store");

      return c.json(outcome, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: "get",
      path: path + "/quotations/comparison",
      middleware,
      tags: ["Organizer operations"],
      request: {
        params: idParams,
        query: z.object({ eventDayId: z.uuid().toLowerCase() }),
      },
      responses: {
        ...errors,
        200: {
          content: json(organizerQuotationComparisonSchema.nullable()),
          description: "Current quotation reviews",
        },
      },
    }),
    async (c) => {
      const result = await getQuotationComparison(
        c.get("db"),
        c.req.valid("param").id,
        c.get("organizer").id,
        c.req.valid("query").eventDayId,
      );

      return result && "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: "post",
      path: path + "/quotations/keep",
      middleware,
      tags: ["Organizer operations"],
      request: { params: idParams, body: body(keepQuotationSchema) },
      responses: {
        ...errors,
        200: {
          content: json(organizerQuotationComparisonSchema),
          description: "Kept current quotation",
        },
      },
    }),
    async (c) => {
      const result = await keepQuotation(
        c.get("db"),
        c.req.valid("param").id,
        c.get("organizer").id,
        c.get("session").user.id,
        c.req.valid("json"),
      );

      if (!result) return jsonError(c, "Quotation not found", 404);

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
  routes.openapi(
    createRoute({
      method: "post",
      path: path + "/quotations/draft",
      middleware,
      tags: ["Organizer operations"],
      request: { params: idParams, body: body(saveDraftBody) },
      responses: {
        ...errors,
        200: {
          content: json(z.object({ draft: privateDraftSchema })),
          description: "Private working draft",
        },
      },
    }),
    async (c) => {
      const result = await saveInquiryQuotationDraft(
        c.get("db"),
        c.req.valid("param").id,
        c.get("organizer").id,
        c.get("session").user.id,
        c.req.valid("json"),
      );

      return "status" in result
        ? jsonError(c, result.message, result.status)
        : c.json(result, 200);
    },
  );
  routes.openapi(
    createRoute({
      ...listAdminQuotationsRoute,
      path: path + "/quotations",
      middleware,
    }),
    listAdminQuotationsRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...prepareQuotationRoute,
      path: path + "/quotations/prepare",
      middleware,
    }),
    prepareQuotationRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...sendQuotationRoute,
      path: path + "/quotations/send",
      middleware,
    }),
    sendQuotationRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...getAdminBookingPackageRoute,
      path: path + "/package",
      middleware,
    }),
    getAdminBookingPackageRouteHandler,
  );
  routes.openapi(createProposal, async (c) => {
    const result = await saveCustomPackageService(
      c.get("db"),
      c.req.valid("param").id,
      c.get("session").user.id,
      c.req.valid("json"),
      true,
      { fromScratch: true },
    );

    return "status" in result
      ? jsonError(c, result.message, result.status)
      : c.json(result, 200);
  });
  routes.openapi(
    createRoute({
      ...updateBookingCustomPackageRoute,
      path: path + "/custom-package",
      middleware,
    }),
    updateBookingCustomPackageRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...getAdminBookingPackageHistoryRoute,
      path: path + "/package-history",
      middleware,
    }),
    getAdminBookingPackageHistoryRouteHandler,
  );
}
