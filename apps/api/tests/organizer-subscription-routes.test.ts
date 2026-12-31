import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  can,
  subscriptionStatuses,
  type SubscriptionAction,
  type SubscriptionStatus,
} from "@event-management/contracts/subscription-status";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import {
  insertDayPackageFixture,
  insertPackageFixture,
  insertServiceFixture,
} from "./helpers/catalog-versions.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

// Legacy admin routes only work for the initial organizer in a
// single-organizer database, so this suite owns a database with just that one.
const database = `em_subscription_routes_${randomUUID().replaceAll("-", "")}`;

const organizerId = "00000000-0000-4000-8000-000000000001";
const slug = "alpha";
const dummyId = "00000000-0000-4000-8000-0000000000ff";

let maintenance: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let ownerId: string;
let customerId: string;
let packageId: string;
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
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );

  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  // No external provider may be reached from this suite.
  globalThis.fetch = async () =>
    Response.json({ error_code: "SERVER_ERROR" }, { status: 503 });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));

  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1, $2, 'Alpha', now())",
    [organizerId, slug],
  );
  ownerId = await user("admin");
  customerId = await user("customer");
  await pool.query(
    "insert into organizer_memberships (organizer_id, user_id, role, activated_at) values ($1, $2, 'owner', now())",
    [organizerId, ownerId],
  );
  packageId = (
    await insertPackageFixture(db, {
      organizer_id: organizerId,
      slug: "package",
      name: "Package",
      price: 1000,
      max_guests: 50,
    })
  ).id;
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

async function user(role: string) {
  const {
    rows: [row],
  } = await pool.query(
    "insert into users (email, role, password_hash) values ($1, $2, 'unused') returning id",
    [`${randomUUID()}@example.test`, role],
  );

  return row.id as string;
}

// A new session per request, so that calling a logout route cannot break later ones.
async function session(userId: string) {
  const token = randomUUID();
  await pool.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
    [userId, hashSessionToken(token)],
  );

  return `em_session=${token}`;
}

async function call(
  method: string,
  path: string,
  options: { as?: string; body?: unknown; token?: string } = {},
) {
  const headers = new Headers({ "x-organizer-slug": slug });

  if (options.as) headers.set("cookie", await session(options.as));

  if (options.token) headers.set("authorization", `Bearer ${options.token}`);

  if (options.body !== undefined)
    headers.set("content-type", "application/json");

  const response = await app.request(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: any;

  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }

  return { status: response.status, body, text };
}

async function ok(...args: Parameters<typeof call>) {
  const response = await call(...args);
  assert.ok(
    response.status >= 200 && response.status < 300,
    `${args[0]} ${args[1]}: ${response.status} ${response.text}`,
  );

  return response.body;
}

async function setStatus(status: SubscriptionStatus) {
  const offset = {
    none: null,
    active: "1 day",
    grace: "-1 day",
    expired: "-8 days",
  }[status];
  await pool.query(
    `insert into organizer_subscriptions (organizer_id, expires_at) values ($1, now() + $2::interval)
     on conflict (organizer_id) do update set expires_at = excluded.expires_at`,
    [organizerId, offset],
  );
}

// The reviewed table of every non-GET route. A new route fails the first test
// until someone decides which group it belongs to.
const manage = `
DELETE /v1/admin/catalog-media/:id
DELETE /v1/admin/organizer-catalog/packages/:id
DELETE /v1/admin/organizer-catalog/services/:id
DELETE /v1/admin/packages/:id
DELETE /v1/admin/services/:id
DELETE /v1/admin/showcase-records/:id
PATCH /v1/admin/booking-requests/:id/custom-package
PATCH /v1/admin/booking-requests/:id/status
PATCH /v1/admin/organizer-catalog/showcases/:id
PATCH /v1/admin/packages/:id
PATCH /v1/admin/services/:id
PATCH /v1/admin/showcase-records/:id
PATCH /v1/organizer-operations/inquiries/:id/custom-package
POST /v1/admin/booking-requests/:id/custom-package
POST /v1/admin/booking-requests/:id/quotations/send
POST /v1/admin/catalog-media
POST /v1/admin/event-days
POST /v1/admin/event-days/:id/cancel
POST /v1/admin/event-days/:id/move
POST /v1/admin/organizer-catalog/packages
POST /v1/admin/organizer-catalog/packages/:id/archive
POST /v1/admin/organizer-catalog/services
POST /v1/admin/organizer-catalog/services/:id/archive
POST /v1/admin/organizer-catalog/showcase-media
POST /v1/admin/organizer-catalog/showcases
POST /v1/admin/organizer-catalog/showcases/:id/publish
POST /v1/admin/organizer-catalog/showcases/:id/unpublish
POST /v1/admin/packages
POST /v1/admin/packages/:id/archive
POST /v1/admin/services
POST /v1/admin/services/:id/archive
POST /v1/admin/showcase-media
POST /v1/admin/showcase-records
POST /v1/admin/showcase-records/:id/publish
POST /v1/admin/showcase-records/:id/unpublish
POST /v1/admin/venues
POST /v1/admin/venues/lookup
POST /v1/admin/venues/:id/archive
POST /v1/organizer-operations/inquiries/:id/clear-wait
POST /v1/organizer-operations/inquiries/:id/confirmation
POST /v1/organizer-operations/inquiries/:id/custom-package
POST /v1/organizer-operations/inquiries/:id/preparation
POST /v1/organizer-operations/inquiries/:id/preparation/days/:eventDayId/staff-link
POST /v1/organizer-operations/inquiries/:id/quotations/draft
POST /v1/organizer-operations/inquiries/:id/quotations/keep
POST /v1/organizer-operations/inquiries/:id/quotations/send
POST /v1/organizer-operations/inquiries/:id/use-latest-version
POST /v1/organizer-operations/inquiries/:id/workflow
POST /v1/organizers/:slug/change-requests/:requestId/decision
PUT /v1/admin/business-information
PUT /v1/admin/organizer-catalog/packages/:id
PUT /v1/admin/organizer-catalog/services/:id
PUT /v1/admin/venues/:id
PUT /v1/organizer-workspaces/:slug/details
`;

// Chat images are sent as multipart to these routes; there is no separate upload.
const message = `
POST /v1/admin/conversations/:id/messages
POST /v1/organizer-operations/conversations/:id/messages
POST /v1/organizer-workspaces/:slug/conversations/:id/messages
`;

const renew = `
POST /v1/organizer-operations/subscription/checkout
`;

const markRead = `
POST /v1/admin/conversations/:id/read
POST /v1/messages/conversations/:id/read
POST /v1/notifications/:id/read
`;

const notOrganizer: Record<string, string[]> = {
  "account sign-in and password": [
    "POST /v1/auth/link/firebase",
    "POST /v1/auth/login",
    "POST /v1/auth/logout",
    "POST /v1/auth/password",
    "POST /v1/auth/password/change",
    "POST /v1/auth/realtime-token",
    "POST /v1/auth/register",
    "POST /v1/auth/sync",
  ],
  "customer action on their own booking or chat": [
    "PATCH /v1/booking-requests/:id/cancel",
    "PATCH /v1/booking-requests/:id/requested-days/:eventDayId/times",
    "POST /v1/booking-requests/:bookingId/days/:dayId/change-requests",
    "POST /v1/booking-requests/:id/days/:dayId/requested-change",
    "POST /v1/messages/conversation/messages",
    "POST /v1/quotations/:id/payment",
    "POST /v1/quotations/:id/response",
  ],
  "customer new business, checked by its service": [
    "POST /v1/booking-requests",
    "POST /v1/messages/conversations",
    "POST /v1/organizers/:organizerId/inquiries",
  ],
  "setup and first payment, also used in none": [
    "PATCH /v1/organizer-onboarding/business",
    "POST /v1/organizer-onboarding/checkout",
    "POST /v1/organizer-onboarding/draft",
  ],
  "crew link token, checked below": ["POST /v1/staff-timeline"],
  "payment provider callback": ["POST /v1/webhooks/xendit"],
};

const lines = (value: string) => value.trim().split("\n");

const guarded = new Map<string, SubscriptionAction>([
  ...lines(manage).map((route) => [route, "manage"] as const),
  ...lines(message).map((route) => [route, "message"] as const),
  ...lines(renew).map((route) => [route, "renew"] as const),
]);

const open = [...lines(markRead), ...Object.values(notOrganizer).flat()];

const registered = () =>
  [
    ...new Set(
      app.routes
        .filter((route) => route.method !== "ALL")
        .map((route) => `${route.method} ${route.path}`),
    ),
  ].sort();

const fill = (path: string) =>
  path.replace(/:(\w+)/g, (_, name) => (name === "slug" ? slug : dummyId));

test("every registered write route is in the reviewed table", () => {
  assert.deepEqual(
    registered().filter((route) => !route.startsWith("GET ")),
    [...guarded.keys(), ...open].sort(),
  );
});

test("every route follows the plan table in all four statuses", async () => {
  const failures: string[] = [];

  for (const status of subscriptionStatuses) {
    await setStatus(status);

    for (const route of registered()) {
      const [method, path] = route.split(" ") as [string, string];
      const action = guarded.get(route);
      const refused = action !== undefined && !can(status, action);
      const response = await call(method, fill(path), { as: ownerId });
      const inactive = response.body?.code === "subscription_inactive";

      if (inactive !== refused || (refused && response.status !== 403))
        failures.push(
          `${status} ${route}: ${response.status} ${response.text}`,
        );
    }
  }

  assert.deepEqual(failures, []);
});

test("a non-member never receives the subscription code", async () => {
  await setStatus("expired");

  for (const route of guarded.keys()) {
    const [method, path] = route.split(" ") as [string, string];
    const response = await call(method, fill(path), { as: customerId });
    assert.ok(
      [403, 404].includes(response.status),
      `${route}: ${response.text}`,
    );
    assert.notEqual(response.body?.code, "subscription_inactive", route);
  }
});

async function booking(
  options: { scheduled?: boolean; quoted?: boolean; date?: string } = {},
) {
  const bookingId = randomUUID();
  const dayId = randomUUID();
  const date = options.date ?? "2099-06-01";
  await pool.query(
    "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1, $2, $3, 'Wedding', 'Asia/Manila', 'Customer', '09123456789', now())",
    [bookingId, organizerId, customerId],
  );

  if (options.scheduled)
    await pool.query(
      "update booking_requests set status = 'accepted' where id = $1",
      [bookingId],
    );

  await pool.query(
    "insert into event_days (id, booking_request_id, event_date, starts_at, ends_at, status, guest_count) values ($1, $2, $3, $4, $5, $6, 20)",
    [
      dayId,
      bookingId,
      date,
      `${date}T08:00:00Z`,
      `${date}T10:00:00Z`,
      options.scheduled ? "scheduled" : "requested",
    ],
  );
  await insertDayPackageFixture(db, {
    event_day_id: dayId,
    package_id: packageId,
    added_by: "customer",
    notes: null,
  });
  const {
    rows: [conversation],
  } = await pool.query(
    "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1, $2, $3) returning id",
    [organizerId, bookingId, customerId],
  );
  const result = {
    bookingId,
    dayId,
    conversationId: conversation.id as string,
    quotationId: "",
  };

  if (options.quoted)
    result.quotationId = await sendQuotation(bookingId, dayId);

  return result;
}

// Uses the organizer routes, so the subscription must be active.
async function sendQuotation(bookingId: string, dayId: string) {
  const path = `/v1/organizer-operations/inquiries/${bookingId}/quotations`;

  const prepare = async () =>
    (await ok("GET", `${path}/prepare?eventDayId=${dayId}`, { as: ownerId }))
      .preparation;

  const preparation = await prepare();
  await ok("POST", `${path}/draft`, {
    as: ownerId,
    body: {
      eventDayId: dayId,
      expectedScopeRevision: preparation.expectedScopeRevision,
      expectedPricingRevision: preparation.expectedPricingRevision,
      expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
      currentOffer: preparation.currentOffer,
      expectedDraftRevision: null,
      terms: null,
      revisionReason: null,
      items: preparation.items.map((row: { item: unknown }) => row.item),
      reviewed: true,
    },
  });
  await pool.query(
    `update event_days set decision_at = now(), decision_by = $2,
       decision_snapshot = public.event_day_decision_scope(id) where id = $1`,
    [dayId, ownerId],
  );
  const { draft } = await prepare();
  const { quotation } = await ok("POST", `${path}/send`, {
    as: ownerId,
    body: {
      requestId: randomUUID(),
      days: [
        {
          eventDayId: dayId,
          expectedDraftRevision: draft.revision,
          expectedPendingReviewIds: [],
        },
      ],
      terms: null,
      downPayment: null,
      expiryDays: null,
    },
  });

  return quotation.id as string;
}

async function snapshot() {
  const { rows } = await pool.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename <> 'sessions' order by tablename",
  );
  const state: Record<string, unknown> = {};

  for (const { tablename } of rows)
    state[tablename] = (
      await pool.query(
        `select count(*), md5(string_agg(t::text, ',' order by t::text)) from "${tablename}" t`,
      )
    ).rows[0];

  return state;
}

test("refused writes save nothing, and the same writes save when active", async () => {
  await setStatus("active");
  const service = await insertServiceFixture(db, {
    organizer_id: organizerId,
    slug: randomUUID(),
    name: "Service",
    description: "Service",
  });
  const change = await booking({ scheduled: true, date: "2099-07-01" });
  const { request: pending } = await ok(
    "POST",
    `/v1/booking-requests/${change.bookingId}/days/${change.dayId}/change-requests`,
    { as: customerId, body: { kind: "cancel", proposedDate: null } },
  );
  const crew = await booking({ scheduled: true, date: "2099-08-01" });
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "update event_days set staff_link_token = $2 where id = $1",
    [crew.dayId, token],
  );
  const preparation = `/v1/organizer-operations/inquiries/${crew.bookingId}/preparation`;

  const addActivity = (title: string, hour: string) => ({
    as: ownerId,
    body: {
      kind: "add_activity",
      eventDayId: crew.dayId,
      activity: title,
      description: title,
      scheduledAt: `2099-08-01T${hour}:00:00Z`,
      isCustomerVisible: false,
    },
  });

  await ok("POST", preparation, addActivity("Arrive", "08"));
  await ok("POST", preparation, addActivity("Leave", "09"));
  const timeline = await ok("GET", "/v1/staff-timeline", { token });
  const [activity, other] = timeline.activities;
  const writes: [string, Parameters<typeof call>][] = [
    ["create", ["POST", preparation, addActivity("Pack up", "10")]],
    [
      "update",
      [
        "POST",
        preparation,
        {
          as: ownerId,
          body: {
            kind: "set_visibility",
            target: "activity",
            id: other.id,
            expectedUpdatedAt: other.updatedAt,
            isCustomerVisible: true,
          },
        },
      ],
    ],
    ["delete", ["DELETE", `/v1/admin/services/${service.id}`, { as: ownerId }]],
    [
      "decision",
      [
        "POST",
        `/v1/organizers/${slug}/change-requests/${pending.id}/decision`,
        { as: ownerId, body: { decision: "approve" } },
      ],
    ],
    [
      "staff tick",
      [
        "POST",
        "/v1/staff-timeline",
        {
          token,
          body: {
            id: activity.id,
            expectedUpdatedAt: activity.updatedAt,
            completed: true,
          },
        },
      ],
    ],
  ];

  for (const status of ["none", "grace", "expired"] as const) {
    await setStatus(status);
    const state = await snapshot();

    for (const [name, args] of writes) {
      const response = await call(...args);
      assert.equal(response.status, 403, `${status} ${name}: ${response.text}`);
      assert.equal(response.body.code, "subscription_inactive", name);
    }

    await ok("GET", "/v1/staff-timeline", { token });
    assert.deepEqual(await snapshot(), state, status);
  }

  await setStatus("active");

  for (const [name, args] of writes) {
    const state = await snapshot();
    await ok(...args);
    assert.notDeepEqual(await snapshot(), state, name);
  }
});

test("organizer reads and existing customer actions work in all four statuses", async () => {
  let month = 0;

  for (const status of subscriptionStatuses) {
    await setStatus("active");

    const next = () =>
      new Date(Date.UTC(2100, month++, 1)).toISOString().slice(0, 10);

    const accept = await booking({ quoted: true, date: next() });
    const decline = await booking({ quoted: true, date: next() });
    const cancel = await booking({ date: next() });
    const edit = await booking({ date: next() });
    const scheduled = await booking({ scheduled: true, date: next() });
    await setStatus(status);
    const as = customerId;

    for (const path of [
      "/v1/organizer-operations/schedule?month=2100-01-01",
      "/v1/organizer-operations/inquiries",
      `/v1/organizer-operations/inquiries/${accept.bookingId}`,
      `/v1/organizer-operations/conversations/${accept.conversationId}`,
      "/v1/organizer-operations/subscription",
      "/v1/admin/venues",
      `/v1/organizer-workspaces/${slug}/details`,
    ])
      await ok("GET", path, { as: ownerId });

    await ok("POST", "/v1/messages/conversation/messages", {
      as,
      body: {
        requestId: randomUUID(),
        conversationId: accept.conversationId,
        body: "Hello",
      },
    });
    await ok("POST", `/v1/quotations/${accept.quotationId}/response`, {
      as,
      body: { action: "accepted", message: null },
    });
    await ok("POST", `/v1/quotations/${decline.quotationId}/response`, {
      as,
      body: { action: "declined", message: "No" },
    });
    await ok("PATCH", `/v1/booking-requests/${cancel.bookingId}/cancel`, {
      as,
      body: { reason: "Plans changed" },
    });
    await ok(
      "POST",
      `/v1/booking-requests/${scheduled.bookingId}/days/${scheduled.dayId}/change-requests`,
      { as, body: { kind: "cancel", proposedDate: null } },
    );

    const detail = async () =>
      (await ok("GET", `/v1/booking-requests/${edit.bookingId}`, { as }))
        .bookingRequest;

    await ok(
      "POST",
      `/v1/booking-requests/${edit.bookingId}/days/${edit.dayId}/requested-change`,
      {
        as,
        body: {
          kind: "reschedule",
          proposedDate: next(),
          expectedUpdatedAt: (await detail()).updatedAt,
        },
      },
    );

    const day = (await detail()).eventDays.find(
      (item: { id: string }) => item.id === edit.dayId,
    );

    await ok(
      "PATCH",
      `/v1/booking-requests/${edit.bookingId}/requested-days/${edit.dayId}/times`,
      {
        as,
        body: {
          startsAt: day.startsAt,
          endsAt: new Date(Date.parse(day.endsAt) + 3_600_000).toISOString(),
          expectedUpdatedAt: (await detail()).updatedAt,
        },
      },
    );
  }
});
