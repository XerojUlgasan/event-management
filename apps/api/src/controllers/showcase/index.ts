import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  requireOrganizerAdmin,
  requireSession,
  requireSystemAdmin,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import {
  uploadShowcaseMediaRoute,
  uploadShowcaseMediaRouteHandler,
} from "./upload-showcase-media.js";
import {
  createShowcaseRecordRoute,
  createShowcaseRecordRouteHandler,
} from "./create-showcase-record.js";
import {
  listAdminShowcaseRecordsRoute,
  listAdminShowcaseRecordsRouteHandler,
} from "./list-admin-showcase-records.js";
import {
  getAdminShowcaseRecordRoute,
  getAdminShowcaseRecordRouteHandler,
} from "./get-admin-showcase-record.js";
import {
  updateShowcaseRecordRoute,
  updateShowcaseRecordRouteHandler,
} from "./update-showcase-record.js";
import {
  deleteShowcaseRecordRoute,
  deleteShowcaseRecordRouteHandler,
} from "./delete-showcase-record.js";
import {
  publishShowcaseRecordRoute,
  publishShowcaseRecordRouteHandler,
  unpublishShowcaseRecordRoute,
  unpublishShowcaseRecordRouteHandler,
} from "./publish-showcase-record.js";
import {
  listPublicShowcaseRecordsRoute,
  listPublicShowcaseRecordsRouteHandler,
} from "./list-public-showcase-records.js";
import {
  getPublicShowcaseRecordRoute,
  getPublicShowcaseRecordRouteHandler,
} from "./get-public-showcase-record.js";
import {
  getShowcaseMediaRoute,
  getShowcaseMediaRouteHandler,
} from "./get-showcase-media.js";

const routes = new OpenAPIHono<HonoEnv>();

// Admin guard — applied to all /admin/showcase* paths.
routes.use("/admin/showcase-media", requireSession, requireSystemAdmin);
routes.use("/admin/showcase-media/*", requireSession, requireSystemAdmin);
routes.use("/admin/showcase-records", requireSession, requireSystemAdmin);
routes.use("/admin/showcase-records/*", requireSession, requireSystemAdmin);

// Admin routes.
routes.openapi(uploadShowcaseMediaRoute, uploadShowcaseMediaRouteHandler);
routes.openapi(createShowcaseRecordRoute, createShowcaseRecordRouteHandler);
routes.openapi(
  listAdminShowcaseRecordsRoute,
  listAdminShowcaseRecordsRouteHandler,
);
routes.openapi(getAdminShowcaseRecordRoute, getAdminShowcaseRecordRouteHandler);
routes.openapi(updateShowcaseRecordRoute, updateShowcaseRecordRouteHandler);
routes.openapi(deleteShowcaseRecordRoute, deleteShowcaseRecordRouteHandler);
routes.openapi(publishShowcaseRecordRoute, publishShowcaseRecordRouteHandler);
routes.openapi(
  unpublishShowcaseRecordRoute,
  unpublishShowcaseRecordRouteHandler,
);

// Only organizer catalog operations use the selected membership. The legacy
// list and delete routes stay behind the single-store guard.
routes.use(
  "/admin/organizer-catalog/showcase-media",
  requireSession,
  requireOrganizerAdmin,
);
routes.use(
  "/admin/organizer-catalog/showcases",
  requireSession,
  requireOrganizerAdmin,
);
routes.use(
  "/admin/organizer-catalog/showcases/*",
  requireSession,
  requireOrganizerAdmin,
);

routes.openapi(
  createRoute({
    ...uploadShowcaseMediaRoute,
    path: "/admin/organizer-catalog/showcase-media",
    tags: ["Organizer catalog"],
  }),
  uploadShowcaseMediaRouteHandler,
);
routes.openapi(
  createRoute({
    ...createShowcaseRecordRoute,
    path: "/admin/organizer-catalog/showcases",
    tags: ["Organizer catalog"],
  }),
  createShowcaseRecordRouteHandler,
);
routes.openapi(
  createRoute({
    ...getAdminShowcaseRecordRoute,
    path: "/admin/organizer-catalog/showcases/{id}",
    tags: ["Organizer catalog"],
  }),
  getAdminShowcaseRecordRouteHandler,
);
routes.openapi(
  createRoute({
    ...updateShowcaseRecordRoute,
    path: "/admin/organizer-catalog/showcases/{id}",
    tags: ["Organizer catalog"],
  }),
  updateShowcaseRecordRouteHandler,
);
routes.openapi(
  createRoute({
    ...publishShowcaseRecordRoute,
    path: "/admin/organizer-catalog/showcases/{id}/publish",
    tags: ["Organizer catalog"],
  }),
  publishShowcaseRecordRouteHandler,
);
routes.openapi(
  createRoute({
    ...unpublishShowcaseRecordRoute,
    path: "/admin/organizer-catalog/showcases/{id}/unpublish",
    tags: ["Organizer catalog"],
  }),
  unpublishShowcaseRecordRouteHandler,
);

// Public routes (no auth).
routes.openapi(
  listPublicShowcaseRecordsRoute,
  listPublicShowcaseRecordsRouteHandler,
);
routes.openapi(
  getPublicShowcaseRecordRoute,
  getPublicShowcaseRecordRouteHandler,
);
routes.openapi(getShowcaseMediaRoute, getShowcaseMediaRouteHandler);

export default routes;
