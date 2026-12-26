import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { buildNotificationEmail } from "../src/services/notifications/build-notification-email.js";
import { hashSessionToken } from "../src/utils/session.js";
import {
  grantLegacyAdmin,
  prepareLegacyOrganizer,
} from "./helpers/legacy-admin-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { testOrganizerId } from "./helpers/test-organizer.js";

const database = `em_quote_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;
let adminCookie: string;
let customerCookie: string;
let otherCookie: string;
let foreignAdminCookie: string;
let foreignOrganizerId: string;
let customerId: string;
let serviceId: string;

before(async () => {
  setTestConfig({ AI_GATEWAY_API_KEY: undefined });
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
  );
  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  adminPool = new Pool({ ...connection, database: process.env.DB_NAME });
  await adminPool.query(`CREATE DATABASE "${database}"`);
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
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: "admin" | "customer") {
    const id = randomUUID(),
      token = randomUUID();
    await pool.query(
      "insert into users (id, email, display_name, password_hash, role) values ($1,$2,$3,'unused',$4)",
      [id, `${id}@example.test`, role, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1,$2,now() + interval '1 hour')",
      [id, hashSessionToken(token)],
    );

    if (role === "admin") await grantLegacyAdmin(pool, id);

    return { id, cookie: `em_session=${token}` };
  }
  const admin = await session("admin");
  adminCookie = admin.cookie;
  const customer = await session("customer");
  customerId = customer.id;
  customerCookie = customer.cookie;
  otherCookie = (await session("customer")).cookie;
  foreignOrganizerId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1,$2,'Foreign organizer',now())",
    [foreignOrganizerId, `foreign-${foreignOrganizerId}`],
  );
  const foreignAdmin = await session("customer");
  foreignAdminCookie = foreignAdmin.cookie;
  await pool.query("update users set role='admin' where id=$1", [
    foreignAdmin.id,
  ]);
  await pool.query(
    "insert into organizer_memberships (organizer_id,user_id,role) values ($1,$2,'admin')",
    [foreignOrganizerId, foreignAdmin.id],
  );
  serviceId = randomUUID();
  await pool.query(
    "insert into services (id, organizer_id, slug, name, description, pricing_mode, base_price_minor, included_minutes, extra_hour_rate_minor) values ($1,$2,$3,'DJ','Music','base_excess',500000,240,50000)",
    [serviceId, testOrganizerId, `dj-${serviceId}`],
  );
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (adminPool) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${database}"`);
    } finally {
      await adminPool.end();
    }
  }
});

function call(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = adminCookie,
) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      Cookie: cookie,
      "x-organizer-id":
        cookie === foreignAdminCookie ? foreignOrganizerId : testOrganizerId,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

async function fixture(withConversation = true) {
  const bookingId = randomUUID(),
    friday = randomUUID(),
    saturday = randomUUID();
  await pool.query(
    "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1,$2,$3,'Wedding','Asia/Manila','Customer','09123456789',now())",
    [bookingId, testOrganizerId, customerId],
  );
  await pool.query(
    "insert into event_days (id, booking_request_id, event_date) values ($1,$3,'2099-01-01'),($2,$3,'2099-01-02')",
    [friday, saturday, bookingId],
  );
  await pool.query(
    "insert into event_days_services (event_day_id, service_id, requested_hours, added_by) values ($1,$3,6,'customer'),($2,$3,3,'customer')",
    [friday, saturday, serviceId],
  );

  if (withConversation)
    await pool.query(
      "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
      [testOrganizerId, bookingId, customerId],
    );

  return { bookingId, friday, saturday };
}

test("booking quotation protects drafts, pricing and customer response", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const prefix = `/organizer-operations/inquiries/${bookingId}/quotations`;

  const prepare = async (eventDayId: string) =>
    (await read(await call(`${prefix}/prepare?eventDayId=${eventDayId}`), 200))
      .preparation;

  const draftInput = (p: any) => ({
    eventDayId: p.eventDayId,
    expectedScopeRevision: p.expectedScopeRevision,
    expectedPricingRevision: p.expectedPricingRevision,
    expectedDayUpdatedAt: p.expectedDayUpdatedAt,
    currentOffer: p.currentOffer,
    expectedDraftRevision: p.draft?.revision ?? null,
    terms: null,
    revisionReason: null,
    reviewed: true,
    items: p.items.map((entry: any) => entry.item),
  });

  const first = draftInput(await prepare(friday));

  const tampered = {
    ...first,
    items: first.items.map((item: any) => ({ ...item, fixedPriceMinor: 1 })),
  };

  await read(await call(`${prefix}/draft`, "POST", tampered), 400);
  const savedFirst = (
    await read(await call(`${prefix}/draft`, "POST", first), 200)
  ).draft;
  const second = draftInput(await prepare(saturday));
  const savedSecond = (
    await read(await call(`${prefix}/draft`, "POST", second), 200)
  ).draft;

  const draft = await pool.query(
    "select id from booking_quotations where booking_request_id=$1 and status='draft'",
    [bookingId],
  );
  assert.equal(draft.rowCount, 1);
  await read(
    await call(
      `/quotations/${draft.rows[0].id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  const history = await read(
    await call(
      `/booking-requests/${bookingId}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(history.quotations, []);

  const input = {
    requestId: randomUUID(),
    days: [
      {
        eventDayId: friday,
        expectedDraftRevision: savedFirst.revision,
        expectedPendingReviewIds: [],
      },
      {
        eventDayId: saturday,
        expectedDraftRevision: savedSecond.revision,
        expectedPendingReviewIds: [],
      },
    ],
    terms: null,
    expiryDays: 7,
    downPayment: { type: "percentage", value: 25 },
  };
  const sent = (await read(await call(`${prefix}/send`, "POST", input), 200))
    .quotation;
  assert.equal(sent.id, draft.rows[0].id);
  assert.equal(sent.days.length, 2);
  assert.deepEqual(
    new Set(sent.days.map((day: any) => day.eventDayId)),
    new Set([friday, saturday]),
  );
  assert.equal(sent.totalAmountMinor, 1100000);
  assert.equal(sent.downPaymentMinor, 275000);
  assert.equal(sent.expiryDays, 7);
  const responsePath = `/quotations/${sent.id}/response`;
  await read(
    await call(
      responsePath,
      "POST",
      { action: "accepted", message: null },
      otherCookie,
    ),
    404,
  );
  await read(
    await call(
      responsePath,
      "POST",
      { action: "accepted", message: null },
      adminCookie,
    ),
    404,
  );
  const accepted = (
    await read(
      await call(
        responsePath,
        "POST",
        { action: "accepted", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.equal(accepted.customerResponse, "accepted");
  assert.equal(accepted.canWithdraw, true);
  const withdrawn = (
    await read(
      await call(
        responsePath,
        "POST",
        { action: "withdraw", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.ok(withdrawn.withdrawnAt);
  assert.equal(withdrawn.canWithdraw, false);
  await read(
    await call(
      responsePath,
      "POST",
      { action: "withdraw", message: null },
      customerCookie,
    ),
    409,
  );
  const answers = await pool.query<{ response: string; emails: number }>(
    `select n.payload->>'response' as response,
        count(e.notification_id)::int as emails
      from notifications n
      left join notification_emails e on e.notification_id = n.id
      where n.type = 'quotation_responded' and n.payload->>'quotationId' = $1
      group by n.source_event_id, n.payload, n.created_at
      order by n.created_at`,
    [sent.id],
  );
  assert.deepEqual(
    answers.rows.map(({ response }) => response),
    ["accepted", "withdrawn"],
  );
  assert.ok(answers.rows.every(({ emails }) => emails > 0));

  setTestConfig({ WEB_ORIGIN: "https://app.example.test" });
  const { rows: stored } = await pool.query(
    `select distinct on (n.source_event_id) n.*, o.name as organizer_name
      from notifications n join organizers o on o.id = n.organizer_id
      where n.payload->>'quotationId' = $1`,
    [sent.id],
  );

  const emails = await Promise.all(
    stored.map((row) => buildNotificationEmail(db, row)),
  );

  assert.equal(emails.length, 3);

  for (const email of emails) assert.match(email!.text, /₱11,000\.00/);

  const quotationEmail = emails.find((email) =>
    email!.subject.includes("quotation is ready"),
  );

  assert.match(quotationEmail!.text, /Down payment: ₱2,750\.00/);
  assert.match(quotationEmail!.text, /Valid until: \w+ \d+, \d{4}/);
  assert.match(
    quotationEmail!.text,
    new RegExp(`/app/messages\\?conversation=[^&]+&quotation=${sent.id}`),
  );
  assert.ok(
    emails.some((email) => email!.subject.includes("accepted your quotation")),
  );
  assert.ok(
    emails.some((email) => email!.subject.includes("withdrew their quotation")),
  );
});
