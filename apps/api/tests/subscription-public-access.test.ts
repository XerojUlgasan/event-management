import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";
import {
  insertPackageFixture,
  insertServiceFixture,
} from "./helpers/catalog-versions.js";
import { grantLegacyAdmin } from "./helpers/legacy-admin-fixture.js";
import { r2Fixture } from "./helpers/r2-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";

// All migrations and fixtures are applied only to this disposable database.
const database = `em_public_access_test_${randomUUID().replaceAll("-", "")}`;

const slug = "test-organizer";

const day = 24 * 60 * 60 * 1000;

const statuses = ["none", "active", "grace", "expired"] as const;

const closed = ["none", "grace", "expired"] as const;

let maintenance: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let admin: string;
let platform: string;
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
  pool = new Pool({
    connectionString: testDatabaseUrl(database),
    options: testOrganizerOptions,
  });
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

  await provisionTestOrganizer(pool);
  setTestConfig({
    SUPABASE_DB_URL: testDatabaseUrl(database),
    ...r2Fixture,
  });
  // Storage is stubbed: no external calls.
  globalThis.fetch = async () => new Response(new Uint8Array(100));
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));

  async function session(role: string) {
    const token = randomUUID();
    const {
      rows: [user],
    } = await pool.query(
      "insert into users (email, display_name, role, password_hash) values ($1, $3, $2, 'unused') returning id",
      [`${role}@example.test`, role, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
      [user.id, hashSessionToken(token)],
    );

    if (role === "admin") await grantLegacyAdmin(pool, user.id);

    return `em_session=${token}`;
  }

  admin = await session("admin");
  platform = await session("super_admin");
  customer = await session("customer");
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

async function setStatus(status: (typeof statuses)[number]) {
  if (status === "none") {
    await pool.query("delete from organizer_subscriptions");

    return;
  }

  const age = { active: 30 * day, grace: -day, expired: -8 * day }[status];
  await activateOrganizerSubscription(pool, testOrganizerId, {
    expiresAt: new Date(Date.now() + age),
  });
}

async function call(path: string, cookie?: string, body?: unknown) {
  const response = await app.request(`/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  return { status: response.status, body: (await response.json()) as any };
}

async function savedRows() {
  const { rows } = await pool.query(
    `select (select count(*) from booking_requests) as bookings,
            (select count(*) from event_days) as days,
            (select count(*) from conversations) as conversations,
            (select count(*) from messages) as messages,
            (select count(*) from notifications) as notifications,
            (select count(*) from audit_events) as audits`,
  );

  return rows[0];
}

test("public pages, new business and existing work follow the subscription status", async () => {
  await setStatus("active");
  const published = new Date();
  const {
    rows: [thumbnail, cover],
  } = await pool.query(
    `insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size)
     values ($1, 'image', 'upload', 'catalog/garden.png', 'image/png', 100),
            ($1, 'image', 'upload', 'showcase/wedding.png', 'image/png', 100) returning id`,
    [testOrganizerId],
  );
  const pkg = await insertPackageFixture(db, {
    thumbnail_media_id: thumbnail.id,
    name: "Garden",
    slug: "garden",
    duration_minutes: 240,
    max_guests: 100,
    price: 150_000,
    published_at: published,
  });
  const service = await insertServiceFixture(db, {
    name: "Flowers",
    slug: "flowers",
    description: "Flowers",
    published_at: published,
  });
  await pool.query(
    "insert into showcase_records (organizer_id, slug, title, description, cover_media_id, published_at) values ($1, 'wedding', 'Wedding', 'A completed event', $2, now())",
    [testOrganizerId, cover.id],
  );

  const requestedDays = [
    {
      date: "2099-01-02",
      guestCount: 50,
      packageId: pkg.id,
      startsAt: "2099-01-02T10:00:00+08:00",
      endsAt: "2099-01-02T14:00:00+08:00",
    },
  ];
  const contact = {
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    requestedDays,
  };
  const inquiry = { ...contact, submissionKey: randomUUID(), notes: "Hello" };
  const booking = {
    ...contact,
    submissionKey: randomUUID(),
    specialRequests: "Music",
  };
  const inquiryPath = `/organizers/${testOrganizerId}/inquiries`;
  const sentInquiry = await call(inquiryPath, customer, inquiry);
  assert.equal(sentInquiry.status, 201, JSON.stringify(sentInquiry.body));
  const sentBooking = await call("/booking-requests", customer, booking);
  assert.equal(sentBooking.status, 201, JSON.stringify(sentBooking.body));
  const bookingId = sentBooking.body.bookingRequest.id;

  // A general chat with no request yet, to start new business from.
  const {
    rows: [chat],
  } = await pool.query(
    "insert into conversations (organizer_id, customer_id) select $1, id from users where role = 'customer' returning id",
    [testOrganizerId],
  );

  const lists: [path: string, items: (body: any) => unknown[]][] = [
    ["/organizer-directory", (body) => body.organizers],
    ["/packages", (body) => body.packages],
    ["/packages?limit=10", (body) => body.packages],
    ["/services", (body) => body.services],
    ["/services?limit=10", (body) => body.services],
    [
      "/showcase-records",
      (body) => Object.values(body).find(Array.isArray) as unknown[],
    ],
  ];

  const details = [
    `/public/organizers/${slug}/details`,
    `/organizers/${slug}/catalog`,
    `/organizers/${slug}/catalog/packages/garden`,
    `/organizers/${slug}/catalog/services/flowers`,
    "/packages/slug/garden",
    "/services/slug/flowers",
    "/showcase-records/wedding",
  ];
  const customerPaths = [
    "/messages/conversations",
    `/messages/conversations/${sentInquiry.body.conversationId}`,
    `/messages/conversations/${chat.id}`,
    "/booking-requests/mine",
    `/booking-requests/${bookingId}`,
    `/booking-requests/${bookingId}/quotations`,
    `/booking-requests/${sentInquiry.body.inquiryId}`,
  ];

  // Ends on active again, which proves renewal restores every page.
  for (const status of [...statuses, "active"] as const) {
    await setStatus(status);
    const open = status === "active";

    for (const [path, items] of lists) {
      const result = await call(path);
      assert.equal(result.status, 200, `${status} ${path}`);
      assert.equal(items(result.body).length > 0, open, `${status} ${path}`);
    }

    for (const path of details)
      assert.equal(
        (await call(path)).status,
        open ? 200 : 404,
        `${status} ${path}`,
      );

    // Photos already shown to customers stay loadable.
    for (const path of [
      `/v1/catalog-media/${thumbnail.id}`,
      `/v1/showcase-media/${cover.id}`,
    ]) {
      const photo = await app.request(path, { headers: { cookie: customer } });
      assert.equal(photo.status, 200, `${status} ${path}`);
      await photo.arrayBuffer();
    }

    for (const [path, cookie] of [
      ["/platform/organizers", platform],
      [`/organizer-workspaces/${slug}/details`, admin],
      ["/admin/organizer-catalog", admin],
      ...customerPaths.map((path) => [path, customer]),
    ] as [string, string][]) {
      const result = await call(path, cookie);
      assert.equal(
        result.status,
        200,
        `${status} ${path} ${JSON.stringify(result.body)}`,
      );
    }
  }

  for (const status of closed) {
    await setStatus(status);
    const before = await savedRows();

    for (const [path, body] of [
      [inquiryPath, { ...inquiry, submissionKey: randomUUID() }],
      [
        inquiryPath,
        {
          ...inquiry,
          submissionKey: randomUUID(),
          conversationId: chat.id,
        },
      ],
      ["/booking-requests", { ...booking, submissionKey: randomUUID() }],
      [
        "/booking-requests",
        {
          ...booking,
          submissionKey: randomUUID(),
          conversationId: chat.id,
        },
      ],
    ] as const) {
      const refused = await call(path, customer, body);
      assert.equal(refused.status, 409, `${status} ${path}`);
      assert.equal(refused.body.code, "subscription_inactive");
    }

    assert.deepEqual(await savedRows(), before, status);

    const retriedInquiry = await call(inquiryPath, customer, inquiry);
    assert.equal(retriedInquiry.status, 201, status);
    assert.deepEqual(retriedInquiry.body, sentInquiry.body);
    const retriedBooking = await call("/booking-requests", customer, booking);
    assert.equal(retriedBooking.status, 201, status);
    assert.equal(retriedBooking.body.bookingRequest.id, bookingId);
    assert.deepEqual(await savedRows(), before, status);
  }
});

test("new business that waited past the expiry for a lock is refused", async () => {
  const {
    rows: [user],
  } = await pool.query("select id from users where role = 'customer'");
  const base = {
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    requestedDays: [{ date: "2099-02-01" }],
  };

  for (const path of [
    `/organizers/${testOrganizerId}/inquiries`,
    "/booking-requests",
  ]) {
    const submissionKey = randomUUID();
    const key = `storefront:${testOrganizerId}:${user.id}:${submissionKey}`;
    const lock = await pool.connect();

    try {
      await lock.query("select pg_advisory_lock(hashtextextended($1, 0))", [
        key,
      ]);
      await activateOrganizerSubscription(pool, testOrganizerId, {
        expiresAt: new Date(Date.now() + 1000),
      });
      const pending = call(path, customer, { ...base, submissionKey });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await lock.query("select pg_advisory_unlock(hashtextextended($1, 0))", [
        key,
      ]);
      const result = await pending;
      assert.equal(result.body.code, "subscription_inactive", path);
    } finally {
      lock.release();
    }
  }
});
