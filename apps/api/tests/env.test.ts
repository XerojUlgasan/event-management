import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { jwtVerify } from "jose";
import { config } from "../src/env.js";
import type { SessionContext } from "../src/types/hono.js";
import { signRealtimeToken } from "../src/utils/auth/sign-realtime-token.js";

function useConfig(context: TestContext, settings: Partial<typeof config>) {
  const original = { ...config };
  Object.assign(config, settings);
  context.after(() => {
    Object.assign(config, original);
  });
}

test("API config is a plain snapshot of raw environment values", (context) => {
  const original = process.env.SUPABASE_DB_URL;
  assert.equal(config.SUPABASE_DB_URL, original);
  context.mock.property(process, "env", {
    ...process.env,
    SUPABASE_DB_URL: original === "fixture" ? "" : "fixture",
  });
  assert.equal(config.SUPABASE_DB_URL, original);

  for (const descriptor of Object.values(
    Object.getOwnPropertyDescriptors(config),
  )) {
    assert.ok("value" in descriptor);
    assert.ok(
      descriptor.value === undefined || typeof descriptor.value === "string",
    );
  }
});

test("Realtime signs with SUP_JWT_KEY on local and hosted Edge", async (context) => {
  const secret = "1234567890-fixture-only-1234567890";
  useConfig(context, { SUP_JWT_KEY: secret });
  const session = {
    sessionId: "fixture-session",
    user: { id: "fixture-user" },
  } as SessionContext;

  const sign = () =>
    signRealtimeToken({ scope: "notifications" }, session, {
      issuedAt: 0,
      expiresAt: 60,
    });

  for (const environment of ["development", "production"]) {
    config.NODE_ENV = environment;
    const { payload } = await jwtVerify(
      await sign(),
      new TextEncoder().encode(secret),
      {
        algorithms: ["HS256"],
        audience: "authenticated",
        currentDate: new Date(30_000),
      },
    );
    assert.equal(payload.clemora_scope, "user_notifications");
  }

  for (const invalid of [undefined, " ".repeat(32), "x".repeat(31)]) {
    config.SUP_JWT_KEY = invalid;
    await assert.rejects(sign, /Realtime token signer is unavailable/);
  }
});
