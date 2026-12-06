import { privateDraftSchema, saveDraftBody } from "../quotations/schemas.js";
import { saveInquiryQuotationDraft } from "../../services/quotations/save-inquiry-quotation-draft.js";
import { z } from "@hono/zod-openapi";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import {
  QUOTATION_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { saveCustomPackageService } from "../../services/booking-requests/save-custom-package.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import {
  addBookingAddonRoute,
  addBookingAddonRouteHandler,
  editBookingAddonRoute,
  editBookingAddonRouteHandler,
  removeBookingAddonRoute,
  removeBookingAddonRouteHandler,
} from "../booking-requests/change-booking-addon.js";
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

const path = "/organizer-operations/inquiries/{id}" as const;

// Membership middleware has already resolved the selected workspace.
export const requireQuotationOrganizerAdmin = createMiddleware<HonoEnv>(
  async (c, next) => {
    c.header("Cache-Control", "private, no-store");

    if (c.get("organizer").inquiryOnly)
      return jsonError(c, "Organizer admin access required", 403);

    await next();
  },
);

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

const middleware = [requireQuotationOrganizerAdmin, authorizeInquiryQuote];

const createProposal = createRoute({
  method: "post",
  path: "/organizer-operations/inquiries/{id}/custom-package",
  middleware,
  tags: ["Organizer operations"],
  request: {
    params: idParams,
    body: body(
      saveSchema.pick({
        name: true,
        maxGuests: true,
        price: true,
        expectedBookingUpdatedAt: true,
      }),
    ),
  },
  responses: saveResponses,
});

export function registerInquiryQuotationRoutes(routes: OpenAPIHono<HonoEnv>) {
  routes.use("/organizer-operations/inquiries/:id/*", (c, next) =>
    bodyLimit({
      maxSize:
        c.req.path.endsWith("/quotations/send") ||
        c.req.path.endsWith("/quotations/draft")
          ? QUOTATION_JSON_BODY_LIMIT_BYTES
          : SMALL_JSON_BODY_LIMIT_BYTES,
    })(c, next),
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
      { ...c.req.valid("json"), sections: [] },
      true,
      { fromScratch: true },
    );

    return "status" in result
      ? jsonError(c, result.message, result.status)
      : c.json(result, 200);
  });
  routes.openapi(
    createRoute({
      ...addBookingAddonRoute,
      path: path + "/addons",
      middleware,
    }),
    addBookingAddonRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...editBookingAddonRoute,
      path: path + "/addons/{addonId}",
      middleware,
    }),
    editBookingAddonRouteHandler,
  );
  routes.openapi(
    createRoute({
      ...removeBookingAddonRoute,
      path: path + "/addons/{addonId}",
      middleware,
    }),
    removeBookingAddonRouteHandler,
  );
}
