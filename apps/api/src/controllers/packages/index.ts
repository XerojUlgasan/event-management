import { OpenAPIHono } from "@hono/zod-openapi";
import {
  requireOrganizerAdmin,
  requireSession,
  requireSystemAdmin,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import {
  listPublicPackagesRoute,
  listPublicPackagesRouteHandler,
} from "./list-public-packages.js";
import {
  getPublicPackageBySlugRoute,
  getPublicPackageBySlugRouteHandler,
} from "./get-public-package-by-slug.js";
import {
  getPublicPackageRoute,
  getPublicPackageRouteHandler,
} from "./get-public-package.js";
import {
  listAdminPackagesRoute,
  listAdminPackagesRouteHandler,
} from "./list-admin-packages.js";
import {
  getAdminPackageRoute,
  getAdminPackageRouteHandler,
} from "./get-admin-package.js";
import {
  createPackageRoute,
  createPackageRouteHandler,
} from "./create-package.js";
import {
  updatePackageRoute,
  updatePackageRouteHandler,
} from "./update-package.js";
import {
  archivePackageRoute,
  archivePackageRouteHandler,
  archiveOrganizerPackageRoute,
  archiveOrganizerPackageRouteHandler,
} from "./archive-package.js";
import {
  deletePackageRoute,
  deletePackageRouteHandler,
  deleteOrganizerPackageRoute,
  deleteOrganizerPackageRouteHandler,
} from "./delete-package.js";
import {
  getOrganizerPackageRoute,
  getOrganizerPackageRouteHandler,
} from "./get-organizer-package.js";
import {
  createOrganizerPackageRoute,
  createOrganizerPackageRouteHandler,
} from "./create-organizer-package.js";
import {
  updateOrganizerPackageRoute,
  updateOrganizerPackageRouteHandler,
} from "./update-organizer-package.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return c.json(
        {
          error: result.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
        },
        400,
      );
  },
});

const admin = requireSystemAdmin;

routes.use("/admin/packages", requireSession, admin);
routes.use("/admin/packages/*", requireSession, admin);
routes.use(
  "/admin/organizer-catalog/packages",
  requireSession,
  requireOrganizerAdmin,
);
routes.use(
  "/admin/organizer-catalog/packages/*",
  requireSession,
  requireOrganizerAdmin,
);

routes.openapi(listPublicPackagesRoute, listPublicPackagesRouteHandler);
routes.openapi(getPublicPackageBySlugRoute, getPublicPackageBySlugRouteHandler);
routes.openapi(getPublicPackageRoute, getPublicPackageRouteHandler);
routes.openapi(listAdminPackagesRoute, listAdminPackagesRouteHandler);
routes.openapi(getAdminPackageRoute, getAdminPackageRouteHandler);
routes.openapi(createPackageRoute, createPackageRouteHandler);
routes.openapi(updatePackageRoute, updatePackageRouteHandler);
routes.openapi(archivePackageRoute, archivePackageRouteHandler);
routes.openapi(deletePackageRoute, deletePackageRouteHandler);
routes.openapi(getOrganizerPackageRoute, getOrganizerPackageRouteHandler);
routes.openapi(createOrganizerPackageRoute, createOrganizerPackageRouteHandler);
routes.openapi(updateOrganizerPackageRoute, updateOrganizerPackageRouteHandler);
routes.openapi(archiveOrganizerPackageRoute, archiveOrganizerPackageRouteHandler);
routes.openapi(deleteOrganizerPackageRoute, deleteOrganizerPackageRouteHandler);

export default routes;
