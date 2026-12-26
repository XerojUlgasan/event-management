import { requireActiveSubscription } from "../../middleware/active-subscription.js";
import { registerOrganizerDayChangeRoutes } from "./day-change-requests.js";
import { OpenAPIHono } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import {
  ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES,
  SMALL_JSON_BODY_LIMIT_BYTES,
  BUSINESS_INFORMATION_JSON_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import {
  requireOrganizerAdmin,
  requireOrganizerInquiryMember,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { registerOrganizerSupportingDocumentRoutes } from "../supporting-documents/organizer-routes.js";
import {
  getDetailsRoute,
  getDetailsHandler,
  saveDetailsRoute,
  saveDetailsHandler,
  getPublicDetailsRoute,
  getPublicDetailsHandler,
} from "./organizer-details.js";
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

routes.use(
  "/organizers/:organizerId/inquiries",
  requireSession,
  bodyLimit({
    maxSize: ORGANIZER_INQUIRY_JSON_BODY_LIMIT_BYTES,
  }),
);
routes.use("/organizer-workspaces", requireSession);
routes.use("/organizer-workspaces/:slug/*", requireSession);

for (const path of ["conversations", "conversations/*", "inquiries/*"])
  routes.use(
    `/organizer-workspaces/:slug/${path}`,
    requireOrganizerInquiryMember,
  );

for (const path of [
  "details",
  "supporting-documents",
  "supporting-documents/*",
])
  routes.use(
    `/organizer-workspaces/:slug/${path}`,
    requireOrganizerAdmin,
    requireActiveSubscription,
  );

routes.use("/organizer-workspaces/:slug/details", async (c, next) => {
  const selected = c.req.header("X-Organizer-Slug");

  if (selected !== undefined && selected !== c.get("organizer").slug)
    return jsonError(c, "Selected organizer does not match workspace", 403);

  await next();
});
routes.use(
  "/organizer-workspaces/:slug/conversations/:id/messages",
  bodyLimit({
    maxSize: SMALL_JSON_BODY_LIMIT_BYTES,
  }),
);
routes.use(
  "/organizer-workspaces/:slug/details",
  bodyLimit({ maxSize: BUSINESS_INFORMATION_JSON_BODY_LIMIT_BYTES }),
);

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
routes.openapi(getDetailsRoute, getDetailsHandler);
routes.openapi(saveDetailsRoute, saveDetailsHandler);
routes.openapi(getPublicDetailsRoute, getPublicDetailsHandler);

registerOrganizerDayChangeRoutes(routes);
registerOrganizerSupportingDocumentRoutes(routes);

export default routes;
