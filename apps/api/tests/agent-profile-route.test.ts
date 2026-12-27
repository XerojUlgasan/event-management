import assert from "node:assert/strict";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { HonoEnv } from "../src/types/hono.js";
import routes from "../src/controllers/ai-agent-settings/index.js";
import { defaultAgentSettings } from "@event-management/contracts/ai-agent-settings";

test("public profile exposes only display name and greeting", async () => {
  const query = {
    selectAll() {
      return this;
    },
    where() {
      return this;
    },
    async executeTakeFirstOrThrow() {
      return {
        display_name: defaultAgentSettings.displayName,
        greeting: defaultAgentSettings.greeting,
        personality: defaultAgentSettings.personality,
        additional_instructions: defaultAgentSettings.additionalInstructions,
        allow_business_information:
          defaultAgentSettings.allowBusinessInformation,
        allow_public_catalog: defaultAgentSettings.allowPublicCatalog,
        revision: 1,
        updated_at: new Date(),
      };
    },
  };

  const app = new OpenAPIHono<HonoEnv>();
  app.use("*", async (c, next) => {
    c.set("db", {
      selectFrom: () => query,
    } as unknown as HonoEnv["Variables"]["db"]);
    await next();
  });
  app.route("/v1", routes);
  const response = await app.request("/v1/ai/agent-profile");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    displayName: defaultAgentSettings.displayName,
    greeting: defaultAgentSettings.greeting,
  });
  assert.equal((await app.request("/v1/admin/ai/agent-settings")).status, 404);
});
