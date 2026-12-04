import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

// All migrations and fixtures are applied only to this disposable database.
const database = `em_subscription_test_${randomUUID().replaceAll("-", "")}`;

const alphaId = "00000000-0000-4000-8000-000000000001";

const betaId = randomUUID();

let maintenance: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let alphaAdmin: string;
let betaAdmin: string;
let customer: string;
const originalFetch = globalThis.fetch;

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

  setTestConfig({
    SUPABASE_DB_URL: testDatabaseUrl(database),
    XENDIT_WEBHOOK_SECRET: "test-callback-token",
    XENDIT_SECRET_KEY: "test-secret",
  });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, 'alpha', 'Alpha'), ($2, 'beta', 'Beta')",
    [alphaId, betaId],
  );
  async function session(
    name: string,
    role: string,
    organizerId: string,
    membershipRole: string,
  ) {
    const token = randomUUID();
    const {
      rows: [user],
    } = await pool.query(
      "insert into users (email, display_name, role, password_hash) values ($1, $2, $3, 'unused') returning id",
      [`${name}@example.test`, name, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
      [user.id, hashSessionToken(token)],
    );
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, $3)",
      [organizerId, user.id, membershipRole],
    );

    return `em_session=${token}`;
  }
  alphaAdmin = await session("alpha-admin", "admin", alphaId, "admin");
  betaAdmin = await session("beta-admin", "admin", betaId, "admin");
  customer = await session("customer", "customer", alphaId, "customer");
});

after(async () => {
  globalThis.fetch = originalFetch;
  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

function request(
  path: string,
  options: {
    cookie?: string;
    slug?: string;
    method?: string;
    body?: unknown;
    callbackToken?: string;
  } = {},
) {
  const headers = new Headers();

  if (options.cookie) headers.set("cookie", options.cookie);

  if (options.slug) headers.set("x-organizer-slug", options.slug);

  if (options.callbackToken)
    headers.set("x-callback-token", options.callbackToken);

  if (options.body !== undefined)
    headers.set("content-type", "application/json");

  return app.request(`/v1${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

const subscriptionPath = "/organizer-operations/subscription";

const checkoutPath = `${subscriptionPath}/checkout`;

test("subscription endpoints require the selected organizer's admin membership", async () => {
  for (const [path, method] of [
    [subscriptionPath, "GET"],
    [checkoutPath, "POST"],
  ] as const) {
    assert.equal((await request(path, { method })).status, 401);
    assert.equal(
      (await request(path, { method, cookie: customer, slug: "alpha" })).status,
      403,
    );
    assert.equal(
      (await request(path, { method, cookie: alphaAdmin, slug: "beta" }))
        .status,
      403,
    );
    assert.equal(
      (await request(path, { method, cookie: betaAdmin, slug: "alpha" }))
        .status,
      403,
    );
  }

  const response = await request(subscriptionPath, {
    cookie: alphaAdmin,
    slug: "alpha",
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).active, false);
});

type ProviderSession = {
  payment_session_id: string;
  payment_id?: string;
  reference_id: string;
  business_id: string;
  status: string;
  amount: number;
  currency: string;
  session_type: string;
  mode: string;
  expires_at: string;
  payment_link_url: string;
};

const sessions = new Map<string, ProviderSession>();

const payments = new Map<string, Record<string, unknown>>();

const createBodies: Record<string, unknown>[] = [];

let providerUnavailable = false;

globalThis.fetch = async (input, init) => {
  const url = new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );

  if (url.origin !== "https://api.xendit.co") return originalFetch(input, init);

  if (providerUnavailable)
    return Response.json(
      { error_code: "SERVER_ERROR", message: "Temporary error" },
      { status: 503 },
    );

  const method = init?.method ?? "GET";

  if (url.pathname === "/sessions" && method === "POST") {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    createBodies.push(body);
    const id = `ps_${randomUUID()}`;
    const session: ProviderSession = {
      payment_session_id: id,
      reference_id: String(body.reference_id),
      business_id: "business_test_123",
      status: "ACTIVE",
      amount: Number(body.amount),
      currency: String(body.currency),
      session_type: "PAY",
      mode: "PAYMENT_LINK",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      payment_link_url: `https://checkout.xendit.co/${id}`,
    };
    sessions.set(id, session);

    return Response.json(session);
  }

  if (url.pathname.startsWith("/sessions/") && method === "GET") {
    const session = sessions.get(url.pathname.split("/").at(-1)!);

    return session
      ? Response.json(session)
      : Response.json({ error_code: "NOT_FOUND" }, { status: 404 });
  }

  if (url.pathname.startsWith("/v3/payments/") && method === "GET") {
    assert.equal(new Headers(init?.headers).get("api-version"), "2024-11-11");
    const payment = payments.get(url.pathname.split("/").at(-1)!);

    return payment
      ? Response.json(payment)
      : Response.json({ error_code: "NOT_FOUND" }, { status: 404 });
  }

  throw new Error(`Unexpected Xendit request ${method} ${url.pathname}`);
};

async function checkout(cookie = alphaAdmin, slug = "alpha") {
  const response = await request(checkoutPath, {
    method: "POST",
    cookie,
    slug,
  });
  assert.equal(response.status, 200, await response.clone().text());

  return response.json() as Promise<{
    paymentId: string;
    checkoutUrl: string;
    expiresAt: string;
  }>;
}

async function paymentRow(id: string) {
  const {
    rows: [row],
  } = await pool.query(
    "select * from organizer_subscription_payments where id = $1",
    [id],
  );
  assert.ok(row);

  return row;
}

function capture(
  paymentId: string,
  timestamp: string,
  overrides: Record<string, unknown> = {},
) {
  const providerId = `pay_${randomUUID()}`;
  const data = {
    payment_id: providerId,
    payment_request_id: `pr_${randomUUID()}`,
    type: "PAY",
    business_id: "business_test_123",
    reference_id: paymentId,
    status: "SUCCEEDED",
    currency: "PHP",
    request_amount: 499.5,
    capture_method: "AUTOMATIC",
    captures: [
      {
        capture_id: `cap_${randomUUID()}`,
        capture_amount: 499.5,
        capture_timestamp: timestamp,
      },
    ],
    ...overrides,
  };
  payments.set(providerId, data);

  return {
    event: "payment.capture",
    business_id: "business_test_123",
    created: timestamp,
    data,
  };
}

function webhook(body: unknown, callbackToken = "test-callback-token") {
  return request("/webhooks/xendit", { method: "POST", body, callbackToken });
}

test("checkout retries and concurrent starts reuse a pending PHP 499.50 session", async () => {
  const [a, b] = await Promise.all([checkout(), checkout()]);
  assert.deepEqual(a, b);
  assert.deepEqual(await checkout(), a);
  assert.match(a.checkoutUrl, /^https:\/\/checkout\.xendit\.co\//);
  assert.equal(createBodies.length, 1);
  assert.equal(createBodies[0].amount, 499.5);
  assert.equal(createBodies[0].currency, "PHP");
  const row = await paymentRow(a.paymentId);
  assert.equal(row.status, "pending");
  assert.equal(row.amount_centavos, 49950);
  assert.equal(row.currency, "PHP");
  await assert.rejects(
    pool.query(
      "update organizer_subscription_payments set amount_centavos = 1 where id = $1",
      [a.paymentId],
    ),
    { code: "23514" },
  );
});

async function subscriptionRow(organizerId = alphaId) {
  const {
    rows: [row],
  } = await pool.query(
    "select * from organizer_subscriptions where organizer_id = $1",
    [organizerId],
  );

  return row;
}

async function sendCapture(
  paymentId: string,
  timestamp: string,
  overrides: Record<string, unknown> = {},
) {
  const event = capture(paymentId, timestamp, overrides);
  const response = await webhook(event);
  assert.equal(response.status, 200, await response.clone().text());

  return event;
}

test("verified capture activates once and renewals use Philippine calendar months", async () => {
  const first = (
    await pool.query(
      "select id from organizer_subscription_payments where subscription_id = (select id from organizer_subscriptions where organizer_id = $1) and status = 'pending'",
      [alphaId],
    )
  ).rows[0].id;
  const event = await sendCapture(first, "2024-01-31T04:00:00.000Z");
  assert.equal((await paymentRow(first)).status, "paid");
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-02-29T04:00:00.000Z",
  );
  assert.equal((await webhook(event)).status, 200);
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-02-29T04:00:00.000Z",
  );
  const early = await checkout();
  await sendCapture(early.paymentId, "2024-02-15T04:00:00.000Z");
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-03-29T04:00:00.000Z",
  );
  const lapsed = await checkout();
  await sendCapture(lapsed.paymentId, "2024-06-05T04:00:00.000Z");
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-07-05T04:00:00.000Z",
  );
  assert.equal((await webhook(event)).status, 200);
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-07-05T04:00:00.000Z",
  );
});

test("mismatched capture and failed payment do not activate; transient provider failure can retry", async () => {
  const attempt = await checkout(betaAdmin, "beta");
  const badAmount = capture(attempt.paymentId, "2026-01-01T00:00:00.000Z", {
    request_amount: 500,
  });
  assert.equal((await webhook(badAmount)).status, 200);
  const badCurrency = capture(attempt.paymentId, "2026-01-01T00:00:00.000Z", {
    currency: "USD",
  });
  assert.equal((await webhook(badCurrency)).status, 200);
  const failed = capture(attempt.paymentId, "2026-01-01T00:00:00.000Z", {
    status: "FAILED",
  });
  failed.event = "payment.failure";
  assert.equal((await webhook(failed)).status, 200);
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  assert.equal((await subscriptionRow(betaId)).expires_at, null);
  assert.deepEqual(await checkout(betaAdmin, "beta"), attempt);
  const valid = capture(attempt.paymentId, "2026-01-01T00:00:00.000Z");
  providerUnavailable = true;
  const failedResponse = await webhook(valid);
  assert.ok(failedResponse.status >= 500);
  providerUnavailable = false;
  const storedEvent = await pool.query(
    "select processed_at from xendit_webhook_events where resource_id = $1",
    [valid.data.payment_id],
  );
  assert.equal(storedEvent.rowCount, 1);
  assert.equal(storedEvent.rows[0].processed_at, null);
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  assert.equal((await webhook(valid)).status, 200);
  assert.equal((await paymentRow(attempt.paymentId)).status, "paid");
});

test("expired and canceled sessions allow a fresh checkout", async () => {
  for (const status of ["EXPIRED", "CANCELED"]) {
    const initial = await checkout();
    const row = await paymentRow(initial.paymentId);
    const session = sessions.get(row.xendit_session_id)!;
    session.status = status;

    if (status === "EXPIRED") {
      const { business_id, ...data } = session;
      const response = await webhook({
        event: "payment_session.expired",
        business_id,
        data,
      });

      assert.equal(response.status, 200);
      assert.equal((await paymentRow(initial.paymentId)).status, "expired");
    }

    const replacement = await checkout();
    assert.notEqual(replacement.paymentId, initial.paymentId);
    assert.equal(
      (await paymentRow(initial.paymentId)).status,
      status.toLowerCase(),
    );
  }
});

test("current verified payment appears active and a bad callback token is rejected", async () => {
  const attempt = await checkout(betaAdmin, "beta");
  const event = capture(attempt.paymentId, new Date().toISOString());
  assert.equal((await webhook(event, "wrong-token")).status, 401);
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  assert.equal((await webhook(event)).status, 200);
  const response = await request(subscriptionPath, {
    cookie: betaAdmin,
    slug: "beta",
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.active, true);
  assert.equal(body.planCode, "starter");
  assert.ok(new Date(body.expiresAt).getTime() > Date.now());
});

test("late out-of-order captures recompute entitlement in payment time order", async () => {
  const later = await checkout();
  await sendCapture(later.paymentId, "2024-09-15T04:00:00.000Z");
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-10-15T04:00:00.000Z",
  );
  const earlier = await checkout();
  await sendCapture(earlier.paymentId, "2024-08-31T04:00:00.000Z");
  assert.equal(
    (await subscriptionRow()).expires_at.toISOString(),
    "2024-10-30T04:00:00.000Z",
  );
});

test("a completed session requires capture and late expiry cannot reverse payment", async () => {
  const attempt = await checkout();
  const row = await paymentRow(attempt.paymentId);
  const session = sessions.get(row.xendit_session_id)!;
  session.status = "COMPLETED";
  const paid = capture(attempt.paymentId, new Date().toISOString());
  const completed = {
    event: "payment_session.completed",
    business_id: session.business_id,
    created: new Date().toISOString(),
    data: {
      ...session,
      payment_id: paid.data.payment_id,
      payment_request_id: paid.data.payment_request_id,
    },
  };
  payments.set(paid.data.payment_id, { ...paid.data, status: "AUTHORIZED" });
  assert.equal((await webhook(completed)).status, 200);
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  const pending = await request(checkoutPath, {
    method: "POST",
    cookie: alphaAdmin,
    slug: "alpha",
  });
  assert.equal(pending.status, 409);

  payments.set(paid.data.payment_id, paid.data);
  assert.equal((await webhook(paid)).status, 200);
  const expiry = (await subscriptionRow()).expires_at;
  assert.equal(
    (
      await webhook({
        ...completed,
        event: "payment_session.expired",
        data: { ...session, status: "EXPIRED" },
      })
    ).status,
    200,
  );
  assert.equal((await paymentRow(attempt.paymentId)).status, "paid");
  assert.deepEqual((await subscriptionRow()).expires_at, expiry);
});

test("reading status recovers a missed callback after verified capture and a later delivery grants no extra time", async () => {
  const attempt = await checkout(betaAdmin, "beta");
  const row = await paymentRow(attempt.paymentId);
  const session = sessions.get(row.xendit_session_id)!;
  const paid = capture(attempt.paymentId, new Date().toISOString());
  session.status = "COMPLETED";
  session.payment_id = paid.data.payment_id;

  const status = () =>
    request(subscriptionPath, { cookie: betaAdmin, slug: "beta" });

  providerUnavailable = true;

  try {
    assert.equal((await status()).status, 200);
    assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  } finally {
    providerUnavailable = false;
  }

  payments.set(paid.data.payment_id, { ...paid.data, currency: "USD" });
  await status();
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  payments.set(paid.data.payment_id, paid.data);
  const responses = await Promise.all([status(), status()]);
  assert.equal((await paymentRow(attempt.paymentId)).status, "paid");
  const recovered = await responses[0].json();
  assert.equal(recovered.active, true);
  assert.deepEqual(await responses[1].json(), recovered);
  assert.equal((await webhook(paid)).status, 200);
  assert.deepEqual(await (await status()).json(), recovered);
});
