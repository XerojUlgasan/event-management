import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  mayaRedirect,
  signedDelivery,
  startPayMongoFixture,
  testKey,
  testPlanId,
  webhookSecret,
} from "./helpers/paymongo-fixture.js";

const database = `em_billing_test_${randomUUID().replaceAll("-", "")}`;

const alpha = randomUUID();

const beta = randomUUID();

const webOrigin = "http://localhost:4321";
const originalFetch = globalThis.fetch;
let maintenance: Pool;
let pool: Pool;
let db: typeof import("../src/db/client.js").db;
let fixture: Awaited<ReturnType<typeof startPayMongoFixture>>;

let servers: ReturnType<typeof serve>[] = [];

let api = "";
let edge = "";
let admin = "";
let outsider = "";
let wrongRole = "";

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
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

  fixture = await startPayMongoFixture();
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);

    return url.origin === "https://api.paymongo.com"
      ? originalFetch(`${fixture.origin}${url.pathname}${url.search}`, init)
      : originalFetch(input, init);
  };
  setTestConfig({
    SUPABASE_DB_URL: testDatabaseUrl(database),
    WEB_ORIGIN: webOrigin,
    PAYMONGO_SECRET_KEY: testKey,
    PAYMONGO_MONTHLY_PLAN_ID: testPlanId,
    PAYMONGO_WEBHOOK_SECRET: webhookSecret,
  });
  const { app } = await import("../src/app.js");
  const { app: edgeApp } = await import("../src/edge/server.js");
  ({ db } = await import("../src/db/client.js"));

  await pool.query(
    "insert into organizers (id, slug, name) values ($1, 'alpha', 'Alpha'), ($2, 'beta', 'Beta')",
    [alpha, beta],
  );
  async function session(name: string, role: string, organizer: string) {
    const token = randomUUID();
    const {
      rows: [user],
    } = await pool.query(
      "insert into users (email, display_name, role, password_hash) values ($1, $2, $3, 'test-only') returning id",
      [`${name}@example.test`, name, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
      [user.id, hashSessionToken(token)],
    );
    await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) values ($1, $2, 'admin')",
      [organizer, user.id],
    );

    return `em_session=${token}`;
  }
  admin = await session("Admin", "admin", alpha);
  outsider = await session("Outsider", "admin", beta);
  wrongRole = await session("Customer", "customer", alpha);

  async function start(fetch: typeof app.fetch) {
    const server = serve({ fetch, hostname: "127.0.0.1", port: 0 });
    servers.push(server);
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");

    return `http://127.0.0.1:${address.port}`;
  }
  api = await start(app.fetch);
  edge = await start(edgeApp.fetch);
});

after(async () => {
  globalThis.fetch = originalFetch;

  for (const server of [...servers, ...(fixture ? [fixture.server] : [])]) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  await db?.destroy();
  await pool?.end();

  if (maintenance) {
    await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
    await maintenance.end();
  }
});

function billing(
  path = "",
  cookie = admin,
  slug: string | null = "alpha",
  body?: unknown,
  base = api,
) {
  return fetch(`${base}/v1/organizer/billing${path}`, {
    method: path ? "POST" : "GET",
    headers: {
      ...(cookie && { Cookie: cookie }),
      ...(slug !== null && { "X-Organizer-Slug": slug }),
      ...(path && { Origin: webOrigin, "Content-Type": "application/json" }),
    },
    body: path ? JSON.stringify(body ?? {}) : undefined,
  });
}

async function savedBilling() {
  const response = await billing("", admin, "alpha", undefined, edge);
  assert.equal(response.status, 200);

  return response.json();
}

async function receive(delivery: RequestInit, base = edge) {
  return fetch(`${base}/v1/webhooks/paymongo`, delivery);
}

const count = async (
  table:
    | "organizer_subscriptions"
    | "organizer_payments"
    | "paymongo_webhook_events",
) =>
  (await pool.query(`select count(*)::int as count from ${table}`)).rows[0]
    .count;

test("billing requires an explicit organizer and saved admin membership in both runtimes", async () => {
  for (const base of [api, edge]) {
    assert.equal((await billing("", "", "alpha", undefined, base)).status, 401);
    assert.equal((await billing("", admin, null, undefined, base)).status, 400);

    for (const path of ["", "/checkout", "/cancel"]) {
      assert.equal(
        (await billing(path, outsider, "alpha", undefined, base)).status,
        403,
      );
      assert.equal(
        (await billing(path, wrongRole, "alpha", undefined, base)).status,
        403,
      );
    }

    const response = await fetch(`${base}/openapi.json`);
    const { paths } = await response.json();

    for (const path of ["", "/checkout", "/cancel"])
      assert.ok(paths[`/v1/organizer/billing${path}`]);
  }
});

test("missing and forbidden test plan configuration cannot create pending charge attempts", async () => {
  setTestConfig({ PAYMONGO_MONTHLY_PLAN_ID: undefined });
  assert.equal((await savedBilling()).checkoutAvailable, false);
  assert.equal((await billing("/checkout")).status, 503);
  setTestConfig({
    PAYMONGO_MONTHLY_PLAN_ID: testPlanId,
    PAYMONGO_SECRET_KEY: "sk_live_fixtureNeverCalled",
  });
  assert.equal((await billing("/checkout")).status, 503);
  setTestConfig({ PAYMONGO_SECRET_KEY: testKey });
  setTestConfig({ PAYMONGO_WEBHOOK_SECRET: undefined });
  assert.equal((await savedBilling()).checkoutAvailable, false);
  assert.equal((await billing("/checkout")).status, 503);
  setTestConfig({ PAYMONGO_WEBHOOK_SECRET: webhookSecret });
  fixture.controls.rejectPlan = true;
  const unavailable = await billing("/checkout");
  assert.equal(unavailable.status, 503);
  assert.match(
    (await unavailable.json()).error,
    /account or monthly plan is unavailable/,
  );
  assert.equal(await count("organizer_subscriptions"), 0);
  fixture.controls.rejectPlan = false;
  fixture.controls.cycleCount = 2;
  assert.equal((await billing("/checkout")).status, 503);
  assert.equal(fixture.attempted.customer, 0);
  assert.equal(await count("organizer_subscriptions"), 0);
  fixture.controls.cycleCount = null;
});

test("lost create response and repeated requests resume one Maya authorization", async () => {
  fixture.controls.loseCreateResponse = true;
  assert.equal((await billing("/checkout")).status, 503);
  const calls = await Promise.all([
    billing("/checkout"),
    billing("/checkout", admin, "alpha", undefined, edge),
  ]);

  for (const response of calls) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).redirectUrl, mayaRedirect);
  }

  assert.deepEqual(fixture.attempted, {
    customer: 1,
    create: 1,
    attach: 1,
    cancel: 0,
  });
  assert.equal(
    fixture.controls.returnUrl,
    `${webOrigin}/app/organizers/${alpha}/billing?paymongo=return`,
  );
  assert.equal(await count("organizer_subscriptions"), 1);
  const billingView = await savedBilling();
  assert.equal(billingView.tier.amountCentavos, 49950);
  assert.equal(billingView.subscription.status, "incomplete");
  assert.equal(billingView.subscription.currentPeriodStart, null);
  assert.equal(billingView.invoices[0].status, "open");
  const other = await billing("", outsider, "beta");
  assert.equal((await other.json()).subscription, null);
});

test("test-only signature and authoritative invoice checks gate paid billing", async () => {
  const initial = fixture.subscriptions[0]!;
  const invoice = fixture.invoiceFor(initial);
  initial.status = "active";
  initial.updated++;
  initial.next = "2027-01-31";
  invoice.attributes.status = "paid";
  invoice.attributes.paid_at = initial.updated;
  const delivery = signedDelivery(
    "evt_FirstPaid",
    "subscription.invoice.paid",
    invoice.id,
    { resource_id: initial.id },
  );
  assert.equal(
    (await receive({ ...delivery, body: `${delivery.body} ` })).status,
    401,
  );
  assert.equal(
    (
      await receive(
        signedDelivery(
          "evt_Live",
          "subscription.invoice.paid",
          invoice.id,
          {},
          true,
        ),
      )
    ).status,
    400,
  );
  assert.equal(await count("paymongo_webhook_events"), 0);

  invoice.attributes.amount = 49951;
  assert.equal((await receive(delivery)).status, 500);
  assert.equal((await savedBilling()).subscription.status, "incomplete");
  const stored = await pool.query(
    "select processed_at, resource_id from paymongo_webhook_events where paymongo_event_id = 'evt_FirstPaid'",
  );
  assert.equal(stored.rows[0].processed_at, null);
  assert.equal(stored.rows[0].resource_id, invoice.id);
  invoice.attributes.amount = 49950;
  invoice.attributes.customer_id = "cus_Other";
  assert.equal((await receive(delivery)).status, 500);
  invoice.attributes.customer_id = initial.customer;
  invoice.attributes.livemode = true;
  assert.equal((await receive(delivery)).status, 500);
  invoice.attributes.livemode = false;
  assert.equal((await receive(delivery, api)).status, 200);
  assert.equal((await receive(delivery)).status, 200);
  const paid = await savedBilling();
  assert.equal(paid.subscription.status, "active");
  assert.equal(paid.subscription.currentPeriodStart, "2026-12-31");
  assert.equal(paid.subscription.currentPeriodEnd, "2027-01-31");
  assert.equal(paid.invoices[0].status, "paid");
  assert.equal(await count("paymongo_webhook_events"), 1);
  assert.equal(await count("organizer_payments"), 1);
});

test("renewal failure and paid retry credit one period; late and duplicate events keep it settled", async () => {
  const initial = fixture.subscriptions[0]!;
  initial.updated++;
  initial.status = "past_due";
  const renewal = fixture.addInvoice(initial, "2027-01-31", "open");
  const failed = signedDelivery(
    "evt_RenewalFailed",
    "subscription.invoice.payment_failed",
    renewal.id,
    { resource_id: initial.id },
  );
  assert.equal((await receive(failed)).status, 200);
  const overdue = await savedBilling();
  assert.equal(overdue.subscription.status, "past_due");
  assert.equal(overdue.subscription.currentPeriodEnd, "2027-01-31");
  assert.equal(overdue.invoices[0].status, "open");
  fixture.payments.set("pay_ValidPayment", {
    payment_intent_id: renewal.attributes.payment_intent.id,
    amount: 49950,
    currency: "PHP",
    livemode: false,
    status: "paid",
    paid_at: initial.updated + 1,
  });
  const paymentFirst = signedDelivery(
    "evt_SequencePayment",
    "payment.paid",
    "pay_ValidPayment",
    { amount: 49950, currency: "PHP" },
  );
  assert.equal((await receive(paymentFirst)).status, 500);
  assert.equal((await savedBilling()).invoices[0].status, "open");

  initial.status = "active";
  initial.updated++;
  initial.next = "2027-02-28";
  renewal.attributes.status = "paid";
  renewal.attributes.paid_at = null;
  const paid = signedDelivery(
    "evt_RenewalPaid",
    "subscription.invoice.paid",
    renewal.id,
    { resource_id: initial.id },
  );
  const late = signedDelivery(
    "evt_LateFailure",
    "subscription.invoice.payment_failed",
    renewal.id,
    { resource_id: initial.id },
  );

  for (const delivery of [paid, paid])
    assert.equal((await receive(delivery)).status, 200);

  initial.status = "past_due";
  assert.equal((await receive(late)).status, 200);
  const refreshed = await savedBilling();
  assert.equal(refreshed.subscription.status, "active");
  assert.equal(refreshed.subscription.currentPeriodStart, "2027-01-31");
  assert.equal(refreshed.subscription.currentPeriodEnd, "2027-02-28");
  assert.equal(refreshed.invoices.length, 2);
  assert.equal(refreshed.invoices[0].status, "paid");
  initial.status = "active";
  const history = await pool.query(
    "select paymongo_event_id from paymongo_webhook_events where livemode = false and resource_id = $1 order by received_at",
    [renewal.id],
  );
  assert.equal(history.rowCount, 3);
  const reader = await pool.connect();

  try {
    await reader.query("begin");
    await reader.query("set local enable_seqscan = off");
    const plan = await reader.query(
      "explain select paymongo_event_id from paymongo_webhook_events where livemode = false and resource_id = $1 order by received_at",
      [renewal.id],
    );
    assert.match(
      JSON.stringify(plan.rows),
      /paymongo_webhook_events_resource_history_idx/,
    );
  } finally {
    await reader.query("rollback");
    reader.release();
  }

  const wrong = signedDelivery(
    "evt_WrongPayment",
    "payment.paid",
    "pay_ValidPayment",
    {
      payment_intent_id: renewal.attributes.payment_intent.id,
      livemode: false,
      amount: 49949,
      currency: "PHP",
    },
  );
  assert.equal((await receive(wrong)).status, 500);
  assert.equal((await receive(paymentFirst)).status, 200);
  const link = await pool.query(
    "select paymongo_payment_id, paid_at from organizer_payments where paymongo_invoice_id = $1",
    [renewal.id],
  );
  assert.equal(link.rows[0].paymongo_payment_id, "pay_ValidPayment");
  assert.equal(link.rows[0].paid_at.getTime(), initial.updated * 1_000);

  fixture.payments.set("pay_OneTime", {
    payment_intent_id: "pi_OneTime",
    amount: 49950,
    currency: "PHP",
    livemode: false,
    status: "paid",
    paid_at: initial.updated,
  });
  assert.equal(
    (
      await receive(
        signedDelivery("evt_OneTimePayment", "payment.paid", "pay_OneTime", {
          amount: 49950,
          currency: "PHP",
        }),
      )
    ).status,
    200,
  );
  assert.equal(await count("organizer_payments"), 2);
});

test("missed renewal webhook is recovered on read; cancellation is verified and preserves history", async () => {
  const initial = fixture.subscriptions[0]!;
  initial.updated++;
  initial.next = "2027-03-31";
  fixture.addInvoice(initial, "2027-02-28", "paid");
  const recovered = await savedBilling();
  assert.equal(recovered.subscription.currentPeriodEnd, "2027-03-31");
  assert.equal(recovered.invoices.length, 3);
  // Cancel after a new payment, before a webhook or browser reload sees it.
  initial.updated++;
  initial.next = "2027-04-30";
  fixture.addInvoice(initial, "2027-03-31", "paid");
  const response = await billing(
    "/cancel",
    admin,
    "alpha",
    { subscriptionId: recovered.subscription.id },
    edge,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).subscription.status, "cancelled");
  const repeated = await billing("/cancel", admin, "alpha", {
    subscriptionId: recovered.subscription.id,
  });
  assert.equal(repeated.status, 200);
  assert.equal(fixture.attempted.cancel, 1);
  const refreshed = await savedBilling();
  assert.equal(refreshed.subscription.currentPeriodEnd, "2027-04-30");
  assert.equal(refreshed.invoices.length, 4);
  assert.equal(refreshed.invoices[0].status, "paid");

  assert.equal((await billing("/checkout")).status, 200);
  const replacement = await savedBilling();
  assert.equal(replacement.subscription.status, "incomplete");
  assert.notEqual(replacement.subscription.id, recovered.subscription.id);
  assert.equal(
    (
      await billing("/cancel", admin, "alpha", {
        subscriptionId: recovered.subscription.id,
      })
    ).status,
    200,
  );
  assert.equal(
    (await savedBilling()).subscription.id,
    replacement.subscription.id,
  );
  assert.equal(fixture.attempted.cancel, 1);
});

test("an empty provider lookup retries only with the prior idempotency key inside its safe window", async () => {
  fixture.controls.loseCreateRequest = true;
  const keyCount = fixture.submittedKeys.length;
  assert.equal((await billing("/checkout", outsider, "beta")).status, 503);
  assert.equal(fixture.submittedKeys.length, keyCount + 1);

  const retry = await billing("/checkout", outsider, "beta");
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).redirectUrl, null);
  assert.equal(fixture.submittedKeys.length, keyCount + 1);

  await pool.query(
    "update organizer_subscriptions set creation_requested_at = now() - interval '24 hours' where organizer_id = $1",
    [beta],
  );
  const expired = await billing("/checkout", outsider, "beta");
  assert.equal(expired.status, 409);
  assert.match((await expired.json()).error, /workspace operator/);
  assert.equal(fixture.submittedKeys.length, keyCount + 1);

  await pool.query(
    "update organizer_subscriptions set creation_requested_at = now() - interval '6 seconds' where organizer_id = $1",
    [beta],
  );
  const retried = await billing("/checkout", outsider, "beta");
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).redirectUrl, mayaRedirect);
  assert.equal(fixture.submittedKeys.length, keyCount + 2);
  assert.equal(
    fixture.submittedKeys[keyCount],
    fixture.submittedKeys[keyCount + 1],
  );
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as count from organizer_subscriptions where organizer_id = $1",
        [beta],
      )
    ).rows[0].count,
    1,
  );
});
