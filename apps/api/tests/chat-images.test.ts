import {
  prepareLegacyOrganizer,
  grantLegacyAdmin,
} from "./helpers/legacy-admin-fixture.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { r2Fixture } from "./helpers/r2-fixture.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { testOrganizerId } from "./helpers/test-organizer.js";

const database = `em_chat_images_test_${randomUUID().replaceAll("-", "")}`;

let admin: Pool, pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let customer: { id: string; cookie: string },
  other: { id: string; cookie: string },
  team: { id: string; cookie: string };
let bytes: Uint8Array;
let storageFailure = false;
let afterStorage: (() => Promise<void>) | undefined;

const objects = new Map<string, Uint8Array>();

const originalFetch = globalThis.fetch;

before(async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database });
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );

  await prepareLegacyOrganizer(pool);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  setTestConfig(r2Fixture);
  const { Image } = await import("imagescript");
  bytes = await new Image(1, 1).fill(0x0000ffff).encodePNG();

  globalThis.fetch = async (input) => {
    assert.ok(input instanceof Request);
    const url = new URL(input.url);
    assert.equal(
      url.origin,
      r2Fixture.S3_API_URL,
      "No external calls in tests",
    );
    assert.ok(url.pathname.startsWith("/test/"));
    const key = decodeURIComponent(url.pathname.slice("/test/".length));

    if (input.method === "PUT") {
      if (storageFailure) return new Response("unavailable", { status: 503 });

      objects.set(key, new Uint8Array(await input.arrayBuffer()));

      if (afterStorage) {
        const callback = afterStorage;
        afterStorage = undefined;
        await callback();
      }

      return new Response("{}", { status: 200 });
    }

    if (input.method === "DELETE") {
      objects.delete(key);

      return new Response(null, { status: 204 });
    }

    const value = objects.get(key);

    return value
      ? new Response(Buffer.from(value))
      : new Response(null, { status: 404 });
  };
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: "customer" | "admin") {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${randomUUID()}@example.test`,
        role,
        password_hash: "unused",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("sessions")
      .values({
        user_id: user.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    if (role === "admin") await grantLegacyAdmin(pool, user.id);

    return { id: user.id, cookie: `em_session=${token}` };
  }
  customer = await session("customer");
  other = await session("customer");
  team = await session("admin");
});
after(async () => {
  globalThis.fetch = originalFetch;
  await db?.destroy();
  await pool?.end();

  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

function call(path: string, cookie = "", body?: unknown) {
  return app.request(`/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Cookie: cookie,
      ...(body instanceof FormData || body === undefined
        ? {}
        : { "Content-Type": "application/json" }),
    },
    ...(body === undefined
      ? {}
      : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
}

function form(
  body = "",
  conversationId?: string,
  requestId = randomUUID(),
  images = [bytes],
) {
  const data = new FormData();
  data.set("body", body);
  data.set("requestId", requestId);

  if (conversationId) data.set("conversationId", conversationId);

  for (const image of images)
    data.append(
      "images",
      new File([Buffer.from(image)], "image.png", { type: "image/png" }),
    );

  return data;
}

async function read(response: Response, status = 201) {
  const value: any = await response.json();
  assert.equal(response.status, status, JSON.stringify(value));

  return value;
}

async function conversation() {
  const { id } = await db
    .insertInto("conversations")
    .values({ customer_id: customer.id, organizer_id: testOrganizerId })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
}

test("human image sends are private, durable and idempotent", async () => {
  const id = await conversation();
  const requestId = randomUUID();
  const sent = await read(
    await call(
      "/messages/conversation/messages",
      customer.cookie,
      form("Photo", id, requestId),
    ),
  );
  const replay = await read(
    await call(
      "/messages/conversation/messages",
      customer.cookie,
      form("Photo", id, requestId),
    ),
  );
  assert.equal(replay.message.id, sent.message.id);
  assert.equal(sent.message.images.length, 1);
  const url = sent.message.images[0].url;

  const readImage = (cookie: string) =>
    app.request(url, { headers: { Cookie: cookie } });

  assert.equal((await readImage(customer.cookie)).status, 200);
  assert.equal((await readImage(other.cookie)).status, 404);
  assert.equal((await readImage(team.cookie)).status, 200);

  // A customer's chat photo loads in every subscription status.
  for (const age of [null, 30, -1, -8]) {
    await pool.query("delete from organizer_subscriptions");

    if (age !== null)
      await activateOrganizerSubscription(pool, testOrganizerId, {
        expiresAt: new Date(Date.now() + age * 24 * 60 * 60 * 1000),
      });

    assert.equal((await readImage(customer.cookie)).status, 200);
  }

  await activateOrganizerSubscription(pool, testOrganizerId);
  const saved = await pool.query(
    "select count(*)::int as count from message_images where message_id = $1",
    [sent.message.id],
  );
  assert.equal(saved.rows[0].count, 1);
});
