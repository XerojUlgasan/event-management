import { requireActiveSubscription } from "../../middleware/active-subscription.js";
import { OpenAPIHono } from "@hono/zod-openapi";
import { jsonError } from "../../utils/service-result.js";
import {
  requireOrganizerAdmin,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import {
  uploadCatalogMediaRoute,
  uploadCatalogMediaRouteHandler,
} from "./upload-catalog-media.js";
import {
  removePendingCatalogMediaRoute,
  removePendingCatalogMediaRouteHandler,
} from "./remove-pending-catalog-media.js";
import {
  getBookingCatalogPhotoRoute,
  getBookingCatalogPhotoRouteHandler,
  getSentCatalogPhotoRoute,
  getSentCatalogPhotoRouteHandler,
  getCatalogMediaRoute,
  getCatalogMediaRouteHandler,
} from "./get-catalog-media.js";

const routes = new OpenAPIHono<HonoEnv>({
  // Malformed media IDs have always returned the same 404 as missing assets.
  defaultHook: (result, c) => {
    if (!result.success) return jsonError(c, "Media not found.", 404);
  },
});

routes.use(
  "/admin/catalog-media",
  requireSession,
  requireOrganizerAdmin,
  requireActiveSubscription,
);
routes.use(
  "/admin/catalog-media/*",
  requireSession,
  requireOrganizerAdmin,
  requireActiveSubscription,
);

routes.openapi(uploadCatalogMediaRoute, uploadCatalogMediaRouteHandler);
routes.openapi(
  removePendingCatalogMediaRoute,
  removePendingCatalogMediaRouteHandler,
);
routes.openapi(getCatalogMediaRoute, getCatalogMediaRouteHandler);

routes.openapi(getSentCatalogPhotoRoute, getSentCatalogPhotoRouteHandler);
routes.openapi(getBookingCatalogPhotoRoute, getBookingCatalogPhotoRouteHandler);

export default routes;
