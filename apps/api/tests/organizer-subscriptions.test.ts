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
let platformAdmin: string;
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
    if (entry.name === "20261205010000_organizer_onboarding")
      await pool.query(
        "insert into organizers (id, slug, name) values ($1, 'alpha', 'Alpha'), ($2, 'beta', 'Beta')",
        [alphaId, betaId],
      );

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
    WEB_ORIGIN: "https://salikha.example.test",
  });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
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
  platformAdmin = await session("platform", "super_admin", alphaId, "admin");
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

const paymentsPath = `${subscriptionPath}/payments`;

test("subscription endpoints require the selected organizer's admin membership", async () => {
  for (const [path, method] of [
    [subscriptionPath, "GET"],
    [checkoutPath, "POST"],
    [paymentsPath, "GET"],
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

  assert.equal(
    (await request(paymentsPath, { cookie: alphaAdmin })).status,
    400,
  );
  const history = await request(paymentsPath, {
    cookie: alphaAdmin,
    slug: "alpha",
  });
  assert.equal(history.status, 200);
  assert.deepEqual(await history.json(), { payments: [] });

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
  payment_request_id?: string;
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
  assert.equal(
    createBodies[0].success_return_url,
    `https://salikha.example.test/app/organizers/${alphaId}/billing`,
  );
  assert.equal(
    createBodies[0].cancel_return_url,
    createBodies[0].success_return_url,
  );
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

  try {
    const unavailable = await request(checkoutPath, {
      method: "POST",
      cookie: betaAdmin,
      slug: "beta",
    });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), {
      error: "Checkout is temporarily unavailable",
    });
    const failedResponse = await webhook(valid);
    assert.ok(failedResponse.status >= 500);
  } finally {
    providerUnavailable = false;
  }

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
  session.payment_id = paid.data.payment_id;
  session.payment_request_id = paid.data.payment_request_id;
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

test("subscription completion retries while the provider session lacks payment linkage", async () => {
  const attempt = await checkout();
  const row = await paymentRow(attempt.paymentId);
  const session = sessions.get(row.xendit_session_id)!;
  const paid = capture(attempt.paymentId, new Date().toISOString());
  const completed = {
    event: "payment_session.completed",
    business_id: session.business_id,
    data: {
      ...session,
      status: "COMPLETED",
      payment_id: paid.data.payment_id,
      payment_request_id: paid.data.payment_request_id,
    },
  };

  const recorded = async () =>
    (
      await pool.query(
        "select processed_at is not null as processed from xendit_webhook_events where resource_id = $1 and event_type = $2",
        [row.xendit_session_id, completed.event],
      )
    ).rows;

  const priorExpiry = (await subscriptionRow()).expires_at;
  session.status = "COMPLETED";

  assert.equal((await webhook(completed)).status, 503);
  assert.deepEqual(await recorded(), [{ processed: false }]);
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  assert.deepEqual((await subscriptionRow()).expires_at, priorExpiry);

  session.payment_id = paid.data.payment_id;
  assert.equal((await webhook(completed)).status, 503);
  assert.deepEqual(await recorded(), [{ processed: false }]);

  session.payment_request_id = paid.data.payment_request_id;
  payments.set(paid.data.payment_id, {
    ...paid.data,
    reference_id: randomUUID(),
  });
  assert.equal((await webhook(completed)).status, 200);
  assert.deepEqual(await recorded(), [{ processed: true }]);
  assert.equal((await paymentRow(attempt.paymentId)).status, "paid");
  const expiry = (await subscriptionRow()).expires_at;
  assert.ok(expiry.getTime() > priorExpiry.getTime());
  assert.equal((await webhook(completed)).status, 200);
  assert.deepEqual((await subscriptionRow()).expires_at, expiry);
});

test("reading status recovers a missed callback after verified capture and a later delivery grants no extra time", async () => {
  const attempt = await checkout(betaAdmin, "beta");
  const row = await paymentRow(attempt.paymentId);
  const session = sessions.get(row.xendit_session_id)!;
  const paid = capture(attempt.paymentId, new Date().toISOString());
  session.status = "COMPLETED";
  session.payment_id = paid.data.payment_id;
  session.payment_request_id = paid.data.payment_request_id;
  const providerPayment = { ...paid.data, reference_id: randomUUID() };

  const status = () =>
    request(subscriptionPath, { cookie: betaAdmin, slug: "beta" });

  providerUnavailable = true;

  try {
    assert.equal((await status()).status, 200);
    assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  } finally {
    providerUnavailable = false;
  }

  payments.set(paid.data.payment_id, { ...providerPayment, currency: "USD" });
  await status();
  assert.equal((await paymentRow(attempt.paymentId)).status, "pending");
  payments.set(paid.data.payment_id, providerPayment);
  const responses = await Promise.all([status(), status()]);
  assert.equal((await paymentRow(attempt.paymentId)).status, "paid");
  const recovered = await responses[0].json();
  assert.equal(recovered.active, true);
  assert.deepEqual(await responses[1].json(), recovered);
  assert.equal(
    (
      await webhook({
        event: "payment_session.completed",
        business_id: session.business_id,
        created: new Date().toISOString(),
        data: session,
      })
    ).status,
    200,
  );
  assert.deepEqual(await (await status()).json(), recovered);
});

const onboardingPath = "/organizer-onboarding";

const draftPath = `${onboardingPath}/draft`;

function readDraft(cookie = customer, organizerId?: string, check = false) {
  const query = new URLSearchParams();

  if (organizerId) query.set("organizerId", organizerId);

  if (check) query.set("checkPayment", "1");

  return request(`${draftPath}?${query}`, { cookie });
}

function saveDraft(name: string, slug: string, cookie = customer) {
  return request(draftPath, { method: "POST", body: { name, slug }, cookie });
}

function startDraft(
  organizerId?: string,
  cookie = customer,
  planCode = "starter",
) {
  return request(`${onboardingPath}/checkout`, {
    method: "POST",
    cookie,
    body: organizerId ? { organizerId, planCode } : undefined,
  });
}

test("Edge dispatch documents and authenticates organizer draft routes", async () => {
  const { app: edge } = await import("../src/edge/server.js");
  const document = await edge.request("/openapi.json");
  assert.equal(document.status, 200);
  const { paths } = await document.json();
  const draft = paths[`/v1${draftPath}`];
  assert.ok(
    draft.get.responses[200].content["application/json"].schema.properties
      .plans,
  );
  assert.ok(draft.post.requestBody.required);

  for (const method of ["GET", "POST"])
    assert.equal(
      (await edge.request(`/v1${draftPath}`, { method })).status,
      401,
    );

  const authenticated = await edge.request(`/v1${draftPath}`, {
    headers: { cookie: customer },
  });
  assert.equal(authenticated.status, 200);
  assert.equal((await authenticated.json()).status, "details");
});

test("Organizer drafts are owner-only and unlock the original workspace after verified capture", async () => {
  const plans = [
    {
      code: "starter",
      name: "Starter",
      amountMinor: 49_950,
      currency: "PHP",
      termMonths: 1,
    },
  ];
  const empty = {
    organizer: null,
    status: "details",
    needsDetails: true,
    plans,
    checkout: null,
  };

  assert.equal((await request(draftPath)).status, 401);
  assert.equal((await readDraft(platformAdmin)).status, 403);
  assert.equal(
    (await saveDraft("Platform", "platform", platformAdmin)).status,
    403,
  );
  assert.equal((await startDraft(undefined, platformAdmin)).status, 403);
  assert.equal((await startDraft()).status, 409);
  assert.deepEqual(await (await readDraft()).json(), empty);
  assert.deepEqual(await (await readDraft(alphaAdmin)).json(), empty);
  assert.equal((await saveDraft("Invalid", "invalid_address")).status, 400);
  assert.equal((await saveDraft("Existing Address", "alpha")).status, 409);

  const saves = await Promise.all([
    saveDraft("  Sample Events  ", "sample-events"),
    saveDraft("Sample Events", "sample-events"),
  ]);
  assert.equal(saves[0].status, 200, await saves[0].clone().text());
  const { organizer } = await saves[0].json();
  assert.equal(saves[1].status, 200);
  assert.deepEqual(await saves[1].json(), { organizer });
  assert.deepEqual(organizer, {
    id: organizer.id,
    slug: "sample-events",
    name: "Sample Events",
  });
  assert.deepEqual(await (await readDraft()).json(), {
    organizer,
    status: "ready",
    needsDetails: false,
    plans,
    checkout: null,
  });
  assert.equal((await subscriptionRow(organizer.id)).plan_code, null);
  assert.equal((await subscriptionRow(organizer.id)).expires_at, null);
  assert.equal((await startDraft()).status, 409);

  const collision = await saveDraft(
    "Other Business",
    organizer.slug,
    betaAdmin,
  );
  assert.equal(collision.status, 409);
  assert.deepEqual(await collision.json(), {
    error: "This storefront address is already taken",
  });
  assert.deepEqual(await (await readDraft(betaAdmin)).json(), empty);
  assert.equal((await readDraft(betaAdmin, organizer.id, true)).status, 404);
  assert.equal((await startDraft(organizer.id, betaAdmin)).status, 404);
  assert.equal(
    (await startDraft(organizer.id, customer, "unknown")).status,
    400,
  );

  const profile = async () =>
    (await request("/me", { cookie: customer })).json();

  const workspaceDetails = () =>
    request(`/organizer-workspaces/${organizer.slug}/details`, {
      cookie: customer,
    });

  const publicCatalog = () => request(`/organizers/${organizer.slug}/catalog`);

  assert.deepEqual((await profile()).organizerMemberships, []);
  assert.deepEqual(
    (await profile()).organizerInquiryMemberships.map(
      ({ id }: { id: string }) => id,
    ),
    [alphaId],
  );
  assert.deepEqual(
    await (await request("/organizer-workspaces", { cookie: customer })).json(),
    {
      organizers: [{ id: alphaId, name: "Alpha", slug: "alpha" }],
    },
  );
  assert.equal((await workspaceDetails()).status, 403);
  assert.equal(
    (
      await request(`/organizer-workspaces/${organizer.slug}/conversations`, {
        cookie: customer,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(subscriptionPath, {
        cookie: customer,
        slug: organizer.slug,
      })
    ).status,
    403,
  );
  assert.equal((await publicCatalog()).status, 404);
  assert.equal(
    (await request(`/public/organizers/${organizer.slug}/details`)).status,
    404,
  );

  const priorSessions = createBodies.length;
  const [first, second] = await Promise.all([
    startDraft(organizer.id),
    startDraft(organizer.id),
  ]);
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal(second.status, 200, await second.clone().text());
  const checkout = await first.json();
  assert.deepEqual(await second.json(), checkout);
  assert.equal(createBodies.length, priorSessions + 1);
  const payload = createBodies.at(-1);
  assert.equal(payload?.amount, 499.5);
  assert.equal(payload?.currency, "PHP");
  assert.equal(
    payload?.success_return_url,
    `https://salikha.example.test/app/organizers?setup=1&organizerId=${organizer.id}&return=payment`,
  );
  assert.equal(payload?.cancel_return_url, payload?.success_return_url);
  const firstPayment = await paymentRow(checkout.paymentId);
  assert.equal(firstPayment.plan_code, "starter");
  assert.equal(
    firstPayment.subscription_id,
    (await subscriptionRow(organizer.id)).id,
  );
  assert.deepEqual(await (await startDraft()).json(), checkout);

  const canceled = sessions.get(firstPayment.xendit_session_id)!;
  canceled.status = "CANCELED";
  assert.deepEqual(await (await readDraft()).json(), {
    organizer,
    status: "open",
    needsDetails: false,
    plans,
    checkout,
  });
  assert.equal((await paymentRow(checkout.paymentId)).status, "pending");
  assert.equal((await readDraft(customer, organizer.id, true)).status, 200);
  assert.equal((await paymentRow(checkout.paymentId)).status, "canceled");
  assert.equal((await workspaceDetails()).status, 403);
  const replacement = await (await startDraft(organizer.id)).json();
  assert.notEqual(replacement.paymentId, checkout.paymentId);

  const completed = sessions.get(
    (await paymentRow(replacement.paymentId)).xendit_session_id,
  )!;
  completed.status = "COMPLETED";
  const verified = capture(replacement.paymentId, new Date().toISOString());
  completed.payment_id = verified.data.payment_id;
  payments.set(verified.data.payment_id, {
    ...verified.data,
    status: "AUTHORIZED",
  });
  assert.deepEqual(
    await (await readDraft(customer, organizer.id, true)).json(),
    {
      organizer,
      status: "processing",
      needsDetails: false,
      plans,
      checkout: null,
    },
  );
  assert.equal((await startDraft(organizer.id)).status, 409);
  assert.equal((await subscriptionRow(organizer.id)).plan_code, null);
  assert.equal((await workspaceDetails()).status, 403);

  payments.set(verified.data.payment_id, verified.data);
  const recovered = await Promise.all([
    readDraft(customer, organizer.id, true),
    readDraft(customer, organizer.id, true),
  ]);

  for (const result of recovered) {
    assert.deepEqual(await result.json(), {
      organizer,
      status: "active",
      needsDetails: false,
      plans,
      checkout: null,
    });
  }

  const ownerGrant = async () =>
    (
      await pool.query(
        "select activated_at from organizer_memberships where organizer_id = $1 and role = 'owner'",
        [organizer.id],
      )
    ).rows[0].activated_at;

  const expiry = (await subscriptionRow(organizer.id)).expires_at;
  const paidAt = new Date(verified.data.captures[0].capture_timestamp);
  assert.deepEqual(await ownerGrant(), paidAt);
  assert.deepEqual((await paymentRow(replacement.paymentId)).paid_at, paidAt);
  assert.equal((await webhook(verified)).status, 200);
  assert.deepEqual((await subscriptionRow(organizer.id)).expires_at, expiry);
  assert.deepEqual(await ownerGrant(), paidAt);
  assert.equal((await startDraft(organizer.id)).status, 409);

  assert.deepEqual((await profile()).organizerMemberships, [
    {
      ...organizer,
      role: "owner",
      isPublic: false,
      setupRequired: false,
      status: "active",
      expiresAt: new Date(expiry).toISOString(),
      graceEndsAt: new Date(
        new Date(expiry).getTime() + 7 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    },
  ]);
  assert.equal((await workspaceDetails()).status, 200);
  assert.equal((await publicCatalog()).status, 404);
  assert.deepEqual(await (await readDraft()).json(), empty);
  assert.deepEqual(
    await (await readDraft(customer, undefined, true)).json(),
    empty,
  );

  const another = await saveDraft("Second Workspace", "second-workspace");
  assert.equal(another.status, 200, await another.clone().text());
  const secondId = (await another.json()).organizer.id;
  assert.notEqual(secondId, organizer.id);
  assert.deepEqual(
    (await profile()).organizerMemberships.map(({ id }: { id: string }) => id),
    [organizer.id],
  );

  providerUnavailable = true;

  try {
    assert.equal((await startDraft(secondId)).status, 503);
  } finally {
    providerUnavailable = false;
  }

  // Losing a create response leaves no session ID to verify with Xendit.
  const {
    rows: [reserved],
  } = await pool.query(
    `update organizer_subscription_payments set checkout_expires_at = now() - interval '1 minute'
     where subscription_id = (select id from organizer_subscriptions where organizer_id = $1)
     returning id`,
    [secondId],
  );
  assert.equal(
    (await (await readDraft(customer, secondId, true)).json()).status,
    "processing",
  );
  assert.equal((await startDraft(secondId)).status, 409);
  assert.equal((await paymentRow(reserved.id)).status, "pending");
});

test("Legacy checkout returns without an ID and paid naming still work", async () => {
  const id = randomUUID();
  const slug = `starter-${id}`;
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, $2, 'Starter workspace')",
    [id, slug],
  );
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) select $1, id, 'owner' from users where email = 'beta-admin@example.test'",
    [id],
  );
  const { startOrganizerCheckout } =
    await import("../src/services/organizer-subscriptions/checkout.js");
  const old = await startOrganizerCheckout(db, id);
  assert.ok(old);

  assert.deepEqual(await (await startDraft(undefined, betaAdmin)).json(), old);
  assert.equal((await readDraft(betaAdmin)).status, 200);
  const verified = capture(old.paymentId, new Date().toISOString());
  const provider = sessions.get(
    (await paymentRow(old.paymentId)).xendit_session_id,
  )!;
  provider.status = "COMPLETED";
  provider.payment_id = verified.data.payment_id;
  const returned = await readDraft(betaAdmin, undefined, true);
  assert.equal(returned.status, 200);
  assert.equal((await returned.json()).status, "active");
  assert.equal((await (await readDraft(betaAdmin)).json()).organizer, null);

  const returnedAfterWebhook = await readDraft(betaAdmin, undefined, true);
  const organizer = { id, slug, name: "Starter workspace" };
  const status = await returnedAfterWebhook.json();
  assert.equal(status.status, "active");
  assert.equal(status.needsDetails, true);
  assert.deepEqual(status.organizer, organizer);
  assert.deepEqual(
    await (await request(onboardingPath, { cookie: betaAdmin })).json(),
    {
      status: "setup",
      organizer,
    },
  );
  const named = await request(`${onboardingPath}/business`, {
    method: "PATCH",
    cookie: betaAdmin,
    body: { organizerId: id, name: "Legacy Events" },
  });
  assert.deepEqual(await named.json(), {
    organizer: { ...organizer, name: "Legacy Events" },
  });
});

test("Saving legacy details keeps the original checkout and return path usable", async () => {
  const id = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name) values ($1, $2, 'Starter workspace')",
    [id, `starter-${id}`],
  );
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role) select $1, id, 'owner' from users where email = 'alpha-admin@example.test'",
    [id],
  );
  const { startOrganizerCheckout } =
    await import("../src/services/organizer-subscriptions/checkout.js");
  const old = await startOrganizerCheckout(db, id);
  assert.ok(old);

  const saved = await saveDraft("Renamed Legacy", "renamed-legacy", alphaAdmin);
  const organizer = { id, slug: "renamed-legacy", name: "Renamed Legacy" };
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { organizer });
  assert.deepEqual(await (await startDraft(id, alphaAdmin)).json(), old);
  await sendCapture(old.paymentId, new Date().toISOString());

  const returned = await (await readDraft(alphaAdmin, undefined, true)).json();
  assert.equal(returned.status, "active");
  assert.equal(returned.needsDetails, false);
  assert.deepEqual(returned.organizer, organizer);
  assert.equal((await (await readDraft(alphaAdmin)).json()).organizer, null);
});

test("organizer setup saves only the selected activated owner membership", async () => {
  const targetId = randomUUID();
  const pendingId = randomUUID();
  const token = randomUUID();
  const {
    rows: [owner],
  } = await pool.query(
    "insert into users (email, password_hash) values ('picker-owner@example.test', 'unused') returning id",
  );
  await pool.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
    [owner.id, hashSessionToken(token)],
  );
  await pool.query(
    `insert into organizers (id, slug, name)
     values ($1, 'picker-selected', 'Selected draft'), ($2, 'picker-pending', 'Pending draft')`,
    [targetId, pendingId],
  );
  await pool.query(
    `insert into organizer_memberships (organizer_id, user_id, role, activated_at)
     values ($1, $3, 'owner', now()), ($2, $3, 'owner', null)`,
    [targetId, pendingId, owner.id],
  );

  const cookie = `em_session=${token}`;

  const name = (organizerId: string, session = cookie) =>
    request("/organizer-onboarding/business", {
      cookie: session,
      method: "PATCH",
      body: { organizerId, name: "Selected Events" },
    });

  assert.equal((await name(pendingId)).status, 409);
  assert.equal((await name(targetId, betaAdmin)).status, 409);

  const saved = await name(targetId);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), {
    organizer: {
      id: targetId,
      slug: "picker-selected",
      name: "Selected Events",
    },
  });
  assert.deepEqual(
    (await pool.query("select name from organizers where id = $1", [pendingId]))
      .rows,
    [{ name: "Pending draft" }],
  );
});

test("Billing returns only the most recent 20 saved Starter attempts for its organizer", async () => {
  // A later foreign-organizer payment and a later non-Starter payment must
  // never take a slot in the selected workspace's bounded response.
  await pool.query(
    `insert into organizer_subscription_payments (
      subscription_id, plan_code, amount_centavos, currency, status,
      checkout_expires_at, created_at, checkout_url, xendit_session_id
    )
    select id, 'starter', 100 + n, 'PHP'::currency_code, 'expired'::subscription_payment_status,
      '2100-01-01T00:00:00Z'::timestamptz,
      '2100-01-01T00:00:00Z'::timestamptz + n * interval '1 day',
      'https://example.test/hidden-checkout', 'test-hidden-session-' || n
    from organizer_subscriptions cross join generate_series(1, 21) as n
    where organizer_id = $1
    union all
    select id, case when organizer_id = $1 then 'future-plan' else 'starter' end,
      1, 'PHP'::currency_code, 'canceled'::subscription_payment_status, '2101-01-01'::timestamptz, '2101-01-01'::timestamptz,
      null, null
    from organizer_subscriptions where organizer_id in ($1, $2)`,
    [betaId, alphaId],
  );

  const result = await request(paymentsPath, {
    cookie: betaAdmin,
    slug: "beta",
  });

  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await result.json(), {
    payments: Array.from({ length: 20 }, (_, index) => ({
      createdAt: new Date(Date.UTC(2100, 0, 22 - index)).toISOString(),
      amountMinor: 121 - index,
      currency: "PHP",
      status: "expired",
    })),
  });
});

test("organizer writes enforce subscription status after membership authorization", async () => {
  const id = "00000000-0000-4000-8000-000000000123";
  const cases = [
    {
      path: `/organizer-operations/conversations/${id}/messages`,
      action: "message",
    },
    {
      path: `/organizers/beta/change-requests/${id}/decision`,
      action: "manage",
    },
    { path: "/organizer-operations/subscription/checkout", action: "renew" },
  ] as const;

  for (const [status, expiry] of [
    ["none", null],
    ["active", "1 day"],
    ["grace", "-1 day"],
    ["expired", "-8 days"],
  ] as const) {
    await pool.query(
      `insert into organizer_subscriptions (organizer_id, expires_at) values ($1, case when $2::text is null then null else now() + $2::interval end)
       on conflict (organizer_id) do update set expires_at = excluded.expires_at`,
      [betaId, expiry],
    );

    for (const { path, action } of cases) {
      const response = await request(path, {
        method: "POST",
        cookie: betaAdmin,
        slug: "beta",
        body: {},
      });
      const body = (await response.json()) as { code?: string };
      const allowed =
        action === "renew" ||
        status === "active" ||
        (action === "message" && status === "grace");
      assert.equal(
        body.code === "subscription_inactive",
        !allowed,
        `${status}: ${path}`,
      );

      if (!allowed) assert.equal(response.status, 403);

      const denied = await request(path, {
        method: "POST",
        cookie: alphaAdmin,
        slug: "beta",
        body: {},
      });
      assert.equal(denied.status, 403);
      assert.notEqual(
        ((await denied.json()) as { code?: string }).code,
        "subscription_inactive",
      );
    }

    assert.equal(
      (
        await request("/organizer-operations/subscription", {
          cookie: betaAdmin,
          slug: "beta",
        })
      ).status,
      200,
    );
  }
});

test("profile status and privacy follow each membership", async () => {
  const owner = randomUUID(),
    admin = randomUUID(),
    inquiry = randomUUID(),
    noRow = randomUUID(),
    nullDate = randomUUID();

  for (const id of [owner, admin, inquiry, noRow, nullDate])
    await pool.query(
      "insert into organizers (id, slug, name) values ($1, $2, 'Status fixture')",
      [id, `status-${id}`],
    );

  const email = `profile-${randomUUID()}@example.test`;
  const registered = await request("/auth/register", {
    method: "POST",
    body: { email, password: "testpass", displayName: "Profile Test" },
  });
  assert.equal(registered.status, 201, await registered.clone().text());
  const user = await registered.json();

  for (const [id, role] of [
    [owner, "owner"],
    [admin, "admin"],
    [inquiry, "customer"],
    [noRow, "admin"],
    [nullDate, "admin"],
  ])
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role, activated_at) values ($1, $2, $3, case when $3::organizer_membership_role = 'owner' then now() else null end)",
      [id, user.id, role],
    );

  await pool.query(
    "insert into organizer_subscriptions (organizer_id, plan_code, expires_at) values ($1, 'starter', now() + interval '1 day'), ($2, 'starter', now() - interval '8 days'), ($3, 'starter', now() - interval '1 day'), ($4, 'starter', null)",
    [owner, admin, inquiry, nullDate],
  );
  const login = await request("/auth/login", {
    method: "POST",
    body: { email, password: "testpass" },
  });
  assert.equal(login.status, 200, await login.clone().text());
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const me = await request("/me", { cookie });
  assert.equal(me.status, 200);

  for (const profile of [await login.json(), await me.json()]) {
    const find = (id: string) =>
      profile.organizerMemberships.find(
        (item: { id: string }) => item.id === id,
      );

    assert.equal(find(owner).status, "active");
    assert.ok(find(owner).expiresAt && find(owner).graceEndsAt);
    assert.equal(find(admin).status, "expired");
    assert.equal(find(noRow).status, "none");
    assert.equal(find(nullDate).status, "none");

    const member = profile.organizerInquiryMemberships.find(
      (item: { id: string }) => item.id === inquiry,
    );

    assert.equal(member.status, "grace");
    assert.equal("expiresAt" in member, false);
    assert.equal("graceEndsAt" in member, false);
  }

  const workspaces = await (
    await request("/organizer-workspaces", { cookie: customer })
  ).json();
  assert.ok(
    workspaces.organizers.some((item: { id: string }) => item.id === alphaId),
  );

  for (const item of workspaces.organizers)
    assert.deepEqual(Object.keys(item).sort(), ["id", "name", "slug"]);

  const plain = await request("/auth/register", {
    method: "POST",
    body: {
      email: `plain-${randomUUID()}@example.test`,
      password: "testpass",
      displayName: "Plain Customer",
    },
  });
  assert.equal(plain.status, 201);
  const plainCookie = plain.headers.get("set-cookie")!.split(";")[0];
  const customerProfile = await (
    await request("/me", { cookie: plainCookie })
  ).json();
  assert.equal(customerProfile.role, "customer");
  assert.equal(customerProfile.organizerMemberships.length, 0);
  const platformProfile = await (
    await request("/me", { cookie: platformAdmin })
  ).json();
  assert.equal(platformProfile.role, "super_admin");
  assert.equal(platformProfile.organizerMemberships.length, 0);
  assert.equal(
    "expiresAt" in platformProfile.organizerInquiryMemberships[0],
    false,
  );
});

test("subscription SQL status observes exact boundaries", async () => {
  const { sql } = await import("kysely");
  const { subscriptionStatus } =
    await import("../src/data/subscriptions/status.js");
  const expiry = "2026-01-01T00:00:00.000Z";

  for (const [time, expected] of [
    ["2025-12-31T23:59:59.999Z", "active"],
    [expiry, "grace"],
    ["2026-01-07T23:59:59.999Z", "grace"],
    ["2026-01-08T00:00:00.000Z", "expired"],
  ]) {
    const result = await sql<{
      status: string;
    }>`select ${subscriptionStatus(sql`${expiry}::timestamptz`, sql`${time}::timestamptz`)} as status`.execute(
      db,
    );
    assert.equal(result.rows[0].status, expected);
  }

  const result = await sql<{
    status: string;
  }>`select ${subscriptionStatus(sql`null::timestamptz`)} as status`.execute(
    db,
  );
  assert.equal(result.rows[0].status, "none");
});
