import { createMiddleware } from "hono/factory";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";

// The inquiry membership middleware has already resolved the selected workspace.
export const requireOrganizerManagement = createMiddleware<HonoEnv>(
  async (c, next) => {
    c.header("Cache-Control", "private, no-store");

    if (c.get("organizer").inquiryOnly)
      return jsonError(c, "Organizer admin access required", 403);

    await next();
  },
);
