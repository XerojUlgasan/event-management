import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { hashSessionToken } from "../../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./set-test-config.js";
import { testOrganizerId } from "./test-organizer.js";

/**
 * A disposable migrated database with two published organizers. "alpha" is the
 * initial organizer, so legacy single-store routes act on it. Both start open.
 */
export async function createExpiryFixture() {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );

  const database = `em_expiry_test_${randomUUID().replaceAll("-", "")}`;
  const maintenance = new Pool({
    connectionString: testDatabaseUrl("postgres"),
  });
  await maintenance.query(`CREATE DATABASE "${database}"`);
  const pool = new Pool({ connectionString: testDatabaseUrl(database) });
  const migrations = new URL("../../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "20261205010100_realtime_dual_account_access")
      // Local PostgreSQL lacks the Supabase policy that later migrations replace.
      await pool.query(`
        create schema if not exists clemora_realtime_access;
        create or replace function clemora_realtime_access.can_receive_conversation(requested_topic text)
          returns boolean language sql as 'select false';
      `);

    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }

  setTestConfig({
    SUPABASE_DB_URL: testDatabaseUrl(database),
    AI_GATEWAY_API_KEY: undefined,
    SUP_JWT_KEY: randomUUID(),
  });
  const { app } = await import("../../src/app.js");
  const { db } = await import("../../src/db/client.js");

  const alphaId = testOrganizerId;
  const betaId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, 'alpha', 'Alpha Events', now()), ($2, 'beta', 'Beta Events', now())",
    [alphaId, betaId],
  );

  /** Inserts a user and session, returning the cookie and user ID. */
  async function session(
    name: string,
    role: "customer" | "admin" | "super_admin" = "customer",
    membership?: { id: string; role: "owner" | "admin" | "customer" },
  ) {
    const token = randomUUID();
    const {
      rows: [user],
    } = await pool.query<{ id: string }>(
      "insert into users (email, display_name, role, password_hash) values ($1, $2, $3, 'unused') returning id",
      [`${name}@example.test`, name, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
      [user!.id, hashSessionToken(token)],
    );

    if (membership)
      await pool.query(
        `insert into organizer_memberships (organizer_id, user_id, role, activated_at)
         values ($1, $2, $3::organizer_membership_role, case when $3::organizer_membership_role = 'owner' then now() end)`,
        [membership.id, user!.id, membership.role],
      );

    return { cookie: `em_session=${token}`, userId: user!.id };
  }

  /** Sets the saved expiry relative to now, e.g. "-1 second". Null clears it. */
  async function setExpiry(organizerId: string, offset: string | null) {
    await pool.query(
      `insert into organizer_subscriptions (organizer_id, plan_code, expires_at)
       values ($1, 'starter', now() + $2::interval)
       on conflict (organizer_id) do update
         set plan_code = excluded.plan_code, expires_at = excluded.expires_at`,
      [organizerId, offset],
    );
  }

  const clearSubscription = (organizerId: string) =>
    pool.query("delete from organizer_subscriptions where organizer_id = $1", [
      organizerId,
    ]);

  function request(
    path: string,
    options: {
      cookie?: string;
      body?: unknown;
      method?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    const headers = new Headers(options.headers);

    if (options.cookie) headers.set("cookie", options.cookie);

    if (options.body !== undefined)
      headers.set("content-type", "application/json");

    return app.request(`/v1${path}`, {
      headers,
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  }

  async function close() {
    await db.destroy();
    await pool.end();
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }

  return {
    alphaId,
    betaId,
    app,
    clearSubscription,
    close,
    db,
    pool,
    request,
    session,
    setExpiry,
  };
}

export type ExpiryFixture = Awaited<ReturnType<typeof createExpiryFixture>>;
