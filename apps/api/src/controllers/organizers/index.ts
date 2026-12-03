import { OpenAPIHono } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import {
  BOOKING_CREATE_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import { requireSession } from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { organizerWorkspaces } from "../../data/organizers/organizers.js";
import {
  listOrganizerDirectoryRoute,
  listOrganizerDirectoryRouteHandler,
} from "./list-organizer-directory.js";
import {
  getOrganizerCatalogRoute,
  getOrganizerCatalogRouteHandler,
} from "./get-organizer-catalog.js";
import {
  createOrganizerInquiryRoute,
  createOrganizerInquiryRouteHandler,
} from "./create-organizer-inquiry.js";
import {
  listOrganizerWorkspacesRoute,
  listOrganizerWorkspacesRouteHandler,
} from "./list-organizer-workspaces.js";
import {
  listOrganizerConversationsRoute,
  listOrganizerConversationsRouteHandler,
} from "./list-organizer-conversations.js";
import {
  getOrganizerConversationRoute,
  getOrganizerConversationRouteHandler,
} from "./get-organizer-conversation.js";
import {
  sendOrganizerReplyRoute,
  sendOrganizerReplyRouteHandler,
} from "./send-organizer-reply.js";
import {
  getOrganizerInquiryRoute,
  getOrganizerInquiryRouteHandler,
} from "./get-organizer-inquiry.js";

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

routes.openapi(listOrganizerDirectoryRoute, listOrganizerDirectoryRouteHandler);
routes.openapi(getOrganizerCatalogRoute, getOrganizerCatalogRouteHandler);
routes.openapi(createOrganizerInquiryRoute, createOrganizerInquiryRouteHandler);
routes.openapi(
  listOrganizerWorkspacesRoute,
  listOrganizerWorkspacesRouteHandler,
);
routes.openapi(
  listOrganizerConversationsRoute,
  listOrganizerConversationsRouteHandler,
);
routes.openapi(
  getOrganizerConversationRoute,
  getOrganizerConversationRouteHandler,
);
routes.openapi(sendOrganizerReplyRoute, sendOrganizerReplyRouteHandler);
routes.openapi(getOrganizerInquiryRoute, getOrganizerInquiryRouteHandler);

export default routes;
