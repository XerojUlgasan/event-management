import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { agentProfileSchema } from "@event-management/contracts/ai-agent-settings";
import { getAgentSettingsService } from "../../services/ai-agent-settings/get-agent-settings.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";

const routes = new OpenAPIHono<HonoEnv>();

routes.openapi(
  createRoute({
    method: "get",
    path: "/ai/agent-profile",
    tags: ["AI agent settings"],
    responses: {
      200: {
        description: "Public assistant identity",
        content: openapiJson(agentProfileSchema),
      },
    },
  }),
  async (c) => {
    const {
      settings: { displayName, greeting },
    } = await getAgentSettingsService(c.get("db"));

    return c.json({ displayName, greeting }, 200);
  },
);

export default routes;
