import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_platform_test_${randomUUID().replaceAll("-", "")}`;

const servers: ReturnType<typeof serve>[] = [];

const baseUrls: string[] = [];

let maintenance: Pool;
let pool: Pool;
let db: typeof import("../src/db/client.js").db;
let superAdmin: string;

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  maintenance = new Pool({ connectionString: testDatabaseUrl("postgres") });
  await maintenance.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ connectionString: testDatabaseUrl(database) });

  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }

  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ db } = await import("../src/db/client.js"));
  const { app: node } = await import("../src/app.js");
  const { app: edge } = await import("../src/edge/server.js");

  for (const app of [node, edge]) {
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    baseUrls.push(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    );
  }

  superAdmin = await createSession("super_admin");
});

after(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

async function createSession(role: string, organizerId?: string) {
  const token = randomUUID();
  const {
    rows: [user],
  } = await pool.query(
    "insert into users (email, role, password_hash) values ($1, $2, 'unused') returning id",
    [`${role}@example.test`, role],
  );
  await pool.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
    [user.id, hashSessionToken(token)],
  );

  if (organizerId)
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'admin')",
      [organizerId, user.id],
    );

  return `em_session=${token}`;
}

async function json(url: string, cookie?: string) {
  const response = await fetch(url, { headers: cookie ? { cookie } : {} });
  assert.equal(
    response.status,
    200,
    `${url}: ${await response.clone().text()}`,
  );

  return response.json();
}

test("platform lists require Super Admin and return empty arrays on an empty database", async () => {
  for (const base of baseUrls) {
    for (const path of ["organizers", "subscriptions"]) {
      const guest = await fetch(`${base}/platform/${path}`);
      assert.equal(guest.status, 401, `${base}/platform/${path}`);
    }

    assert.deepEqual(await json(`${base}/platform/organizers`, superAdmin), {
      organizers: [],
    });
    const { subscriptions, asOf } = await json(
      `${base}/platform/subscriptions`,
      superAdmin,
    );
    assert.deepEqual(subscriptions, []);
    assert.equal(new Date(asOf).toISOString(), asOf);
  }
});

test("platform lists use saved visibility and subscription rows with a separate public projection", async () => {
  const legacy = randomUUID();
  const pending = randomUUID();
  const active = "30000000-0000-4000-8000-000000000001";
  const expiring = "30000000-0000-4000-8000-000000000002";
  const expired = randomUUID();
  const cover = randomUUID();
  const publishedAt = "2026-12-01T09:00:00.000Z";
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const activeExpiry = new Date(now + 90 * day).toISOString();
  const expiringExpiry = new Date(now + 10 * day).toISOString();
  const expiredExpiry = new Date(now - day).toISOString();

  await pool.query(
    `insert into organizers (id, slug, name, published_at) values
       ($4, 'expiring', 'Citrus', null), ($5, 'expired', 'Daylight', null),
       ($1, 'legacy', 'Acacia', $6), ($2, 'pending', 'Bay', null),
       ($3, 'active', 'Citrus', null)`,
    [legacy, pending, active, expiring, expired, publishedAt],
  );
  await pool.query(
    "insert into business_information (organizer_id, information) values ($1, $2::jsonb)",
    [
      legacy,
      { about: { description: "Public profile" }, location: { city: "Davao" } },
    ],
  );
  await pool.query(
    "insert into media_assets (id, organizer_id, kind, source, url) values ($1, $2, 'image', 'sample', '/images/wedding.jpg')",
    [cover, legacy],
  );
  await pool.query(
    "insert into venues (organizer_id, name, slug, thumbnail_media_id, published_at) values ($1, 'Hall', 'hall', $2, $3)",
    [legacy, cover, publishedAt],
  );
  await pool.query(
    `insert into organizer_subscriptions (organizer_id, plan_code, expires_at) values
       ($2, 'starter', $5), ($4, 'starter', $7), ($1, null, null), ($3, 'starter', $6)`,
    [
      pending,
      active,
      expiring,
      expired,
      activeExpiry,
      expiringExpiry,
      expiredExpiry,
    ],
  );
  const admin = await createSession("admin", legacy);
  const customer = await createSession("customer");
  const publicProfile = {
    id: legacy,
    slug: "legacy",
    name: "Acacia",
    location: "Davao",
    description: "Public profile",
    imageUrl: `/v1/catalog-media/${cover}`,
  };

  for (const base of baseUrls) {
    for (const path of ["organizers", "subscriptions"]) {
      for (const cookie of [admin, customer]) {
        const url = `${base}/platform/${path}`;
        const response = await fetch(url, { headers: { cookie } });
        assert.equal(response.status, 403, url);
      }
    }

    assert.deepEqual(await json(`${base}/organizer-directory`), {
      organizers: [publicProfile],
    });
    assert.deepEqual(await json(`${base}/platform/organizers`, superAdmin), {
      organizers: [
        { ...publicProfile, publishedAt },
        ...[
          { id: pending, slug: "pending", name: "Bay" },
          { id: active, slug: "active", name: "Citrus" },
          { id: expiring, slug: "expiring", name: "Citrus" },
          { id: expired, slug: "expired", name: "Daylight" },
        ].map((profile) => ({
          ...profile,
          location: "",
          description: "",
          imageUrl: null,
          publishedAt: null,
        })),
      ],
    });

    const beforeRequest = Date.now();
    const result = await json(`${base}/platform/subscriptions`, superAdmin);
    const asOf = new Date(result.asOf);
    assert.equal(asOf.toISOString(), result.asOf);
    assert.ok(asOf.getTime() >= beforeRequest && asOf.getTime() <= Date.now());
    assert.deepEqual(result, {
      asOf: result.asOf,
      subscriptions: [
        {
          organizerId: pending,
          organizerName: "Bay",
          planCode: null,
          expiresAt: null,
        },
        {
          organizerId: active,
          organizerName: "Citrus",
          planCode: "starter",
          expiresAt: activeExpiry,
        },
        {
          organizerId: expiring,
          organizerName: "Citrus",
          planCode: "starter",
          expiresAt: expiringExpiry,
        },
        {
          organizerId: expired,
          organizerName: "Daylight",
          planCode: "starter",
          expiresAt: expiredExpiry,
        },
      ],
    });
  }
});
