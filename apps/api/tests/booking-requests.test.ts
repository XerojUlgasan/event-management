import type { BookingDraftPatch } from "@event-management/contracts/booking-draft";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import { grantLegacyAdmin } from "./helpers/legacy-admin-fixture.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_booking_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let admin: Pool;
let pool: Pool;
let adminCookie: string;
let superAdminCookie: string;
let customerCookie: string;
let otherCustomerCookie: string;
let customerId: string;
let otherCustomerId: string;

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database, options: testOrganizerOptions });
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );
  }

  await provisionTestOrganizer(pool);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));

  async function session(
    role: "admin" | "customer" | "super_admin",
    name: string,
  ) {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${role}-${randomUUID()}@example.test`,
        display_name: name,
        password_hash: "unused",
        role,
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

    return { cookie: `em_session=${token}`, id: user.id };
  }

  ({ cookie: adminCookie } = await session("admin", "Admin Person"));
  ({ cookie: superAdminCookie } = await session(
    "super_admin",
    "Platform Admin",
  ));
  const customer = await session("customer", "Customer One");
  customerCookie = customer.cookie;
  customerId = customer.id;
  const other = await session("customer", "Customer Two");
  otherCustomerCookie = other.cookie;
  otherCustomerId = other.id;
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

function call(path: string, method = "GET", body?: unknown, cookie?: string) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.status === 204 ? null : response.json();
}

test("manual requests enforce roles, daily package availability, ownership and status history", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Garden",
      slug: "garden",
      duration_minutes: 37 * 60,
      max_guests: 100,
      price: 150_000,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    specialRequests: "Music",
    requestedDays: [
      {
        date: "2099-01-02",
        guestCount: 120,
        packageId: pkg.id,
        startsAt: "2099-01-02T20:00:00+08:00",
        endsAt: "2099-01-04T09:00:00+08:00",
      },
    ],
  };
  await read(await call("/booking-requests", "POST", input), 401);
  await read(
    await call("/booking-requests", "POST", input, superAdminCookie),
    403,
  );
  await read(
    await call("/admin/booking-requests", "GET", undefined, customerCookie),
    403,
  );

  for (const date of [
    "2020-01-01",
    "2027-02-29",
    "0000-01-01",
    "2099-13-01",
    "01-02-2099",
  ]) {
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, requestedDays: [{ date }] },
        customerCookie,
      ),
      400,
    );
  }

  for (const invalid of [
    { contactName: " " },
    { timeZone: "Wrong/Zone" },
    { phoneNumber: "invalid" },
    { requestedDays: [] },
    { dateFlexible: true },
    { requestedDays: [input.requestedDays[0], input.requestedDays[0]] },
    {
      requestedDays: [
        { ...input.requestedDays[0], startsAt: "2099-01-03T20:00:00+08:00" },
      ],
    },
    {
      requestedDays: [{ ...input.requestedDays[0], startsAt: null }],
    },
    { packageId: pkg.id },
  ])
    await read(
      await call(
        "/booking-requests",
        "POST",
        { ...input, ...invalid },
        customerCookie,
      ),
      400,
    );

  const missing = await read(
    await call(
      "/booking-requests",
      "POST",
      {
        ...input,
        requestedDays: [{ ...input.requestedDays[0], packageId: randomUUID() }],
      },
      customerCookie,
    ),
    409,
  );
  assert.equal(missing.code, "listing_unavailable");
  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key=$1",
        [input.submissionKey],
      )
    ).rowCount,
    0,
  );
  const created = (
    await read(
      await call("/booking-requests", "POST", input, customerCookie),
      201,
    )
  ).bookingRequest;
  assert.deepEqual(created.inquiryDetails, {
    contact: { name: "Customer", phoneNumber: "09123456789" },
    notes: "Music",
    budget: null,
  });
  assert.equal(created.eventDays[0].packageId, pkg.id);
  assert.equal(created.eventDays[0].packageName, "Garden");
  assert.equal(created.eventDays[0].guestCount, 120);
  assert.equal(created.eventDays[0].startsAt, "2099-01-02T12:00:00.000Z");
  assert.equal(created.eventDays[0].endsAt, "2099-01-04T01:00:00.000Z");
  assert.equal(created.eventDays[0].endDate, "2099-01-04");
  assert.equal(created.eventDays[0].packageMaxGuests, 100);
  assert.equal(created.customerId, customerId);
  assert.equal(created.status, "under_review");
  assert.equal(
    (
      await read(
        await call("/booking-requests", "POST", input, customerCookie),
        201,
      )
    ).bookingRequest.id,
    created.id,
  );
  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key=$1",
        [input.submissionKey],
      )
    ).rowCount,
    1,
  );
  await read(
    await call(
      `/booking-requests/${created.id}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/booking-requests/${created.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  await read(
    await call(
      `/admin/booking-requests/${created.id}/status`,
      "PATCH",
      { status: "needs_details", reason: "Details needed" },
      adminCookie,
    ),
    200,
  );
  const history = await read(
    await call(
      `/booking-requests/${created.id}/status-history`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    history.history.map((item: { status: string }) => item.status),
    ["under_review", "needs_details"],
  );
  await db
    .updateTable("packages")
    .set({ name: "Updated Garden", max_guests: 200 })
    .where("id", "=", pkg.id)
    .execute();
  const current = (
    await read(
      await call(
        `/booking-requests/${created.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(current.eventDays[0].packageName, "Updated Garden");
  assert.equal(current.eventDays[0].packageMaxGuests, 200);
  assert.equal(current.eventDays[0].id, created.eventDays[0].id);
  const spec: any = await (await app.request("/openapi.json")).json();
  assert.ok(spec.paths["/v1/booking-requests"].post);
  assert.ok(spec.paths["/v1/admin/booking-requests/{id}/status"].patch);
});

test("admin request filters, cursor pages and calendar counts use preferred dates", async () => {
  const ids = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ]
    .sort()
    .reverse();
  const rows = [
    [ids[0], "2098-02-02", "under_review"],
    [ids[1], "2098-02-02", "under_review"],
    [ids[2], "2098-02-03", "under_review"],
    [ids[3], "2098-02-02", "accepted"],
    [ids[4], "2098-03-01", "under_review"],
  ];

  for (const [id, date, status] of rows) {
    await pool.query(
      `INSERT INTO booking_requests (id, customer_id, event_type, time_zone, contact_name, phone_number, status, submitted_at)
       VALUES ($1, $2, 'Wedding', 'Asia/Manila', 'Customer', '09123456789', $3, '2098-01-01T00:00:00.123456Z')`,
      [id, customerId, status],
    );
    await recordSubmissionAudit(pool, id!);
    await pool.query(
      "UPDATE audit_events SET action = 'booking_request.submitted_manual' WHERE entity_id = $1 AND action = 'booking_request.submitted_storefront'",
      [id],
    );
    await pool.query(
      "INSERT INTO event_days (booking_request_id, event_date, status) VALUES ($1, $2, 'requested')",
      [id, date],
    );
  }

  const base =
    "/admin/booking-requests?status=under_review&preferredDate=2098-02-02&limit=1";
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  const second = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    [first.bookingRequests[0].id, second.bookingRequests[0].id],
    ids.slice(0, 2),
  );
  assert.equal(second.nextCursor, null);
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(calendar.dailyCounts, [
    { preferredDate: "2098-02-02", count: 2 },
    { preferredDate: "2098-02-03", count: 1 },
  ]);
  const all = await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(all.dailyCounts, [
    { preferredDate: "2098-02-02", count: 3 },
    { preferredDate: "2098-02-03", count: 1 },
  ]);

  for (const path of [
    "/admin/booking-requests?limit=51",
    "/admin/booking-requests?status=unknown",
    "/admin/booking-requests?preferredDate=2098-02-30",
    "/admin/booking-requests?cursor=bad",
    "/admin/booking-requests/calendar?month=2098-13",
  ])
    await read(await call(path, "GET", undefined, adminCookie), 400);

  await read(
    await call(
      "/admin/booking-requests/calendar?month=2098-02",
      "GET",
      undefined,
      customerCookie,
    ),
    403,
  );
  const spec: any = await (await app.request("/openapi.json")).json();
  assert.ok(spec.paths["/v1/admin/booking-requests/calendar"].get);
});

test("booking request pagination crosses the 50-item boundary without duplicates", async () => {
  const inserted = await pool.query(
    `INSERT INTO booking_requests (customer_id, event_type, time_zone, contact_name, phone_number, status, submitted_at)
     SELECT $1, 'Wedding', 'Asia/Manila', 'Customer', '09123456789', 'under_review',
       '2097-01-01T00:00:00.123000Z'::timestamptz + (n / 4) * interval '1 microsecond'
     FROM generate_series(1, 53) AS n RETURNING id`,
    [customerId],
  );

  for (const { id } of inserted.rows) {
    await recordSubmissionAudit(pool, id);
    await pool.query(
      "UPDATE audit_events SET action = 'booking_request.submitted_manual' WHERE entity_id = $1 AND action = 'booking_request.submitted_storefront'",
      [id],
    );
    await pool.query(
      "INSERT INTO event_days (booking_request_id, event_date, status) VALUES ($1, '2097-05-11', 'requested'), ($1, '2097-05-12', 'requested')",
      [id],
    );
  }

  const expected = (
    await pool.query(
      "SELECT id FROM booking_requests WHERE id = ANY($1::uuid[]) ORDER BY submitted_at DESC, id DESC",
      [inserted.rows.map(({ id }) => id)],
    )
  ).rows.map((row) => row.id);

  await assert.rejects(
    pool.query(
      "INSERT INTO event_days (booking_request_id, event_date, status) VALUES ($1, '2097-05-12', 'requested')",
      [expected[0]],
    ),
    { code: "23505" },
  );
  const base =
    "/admin/booking-requests?status=under_review&preferredDate=2097-05-12&limit=50";
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  assert.equal(first.bookingRequests.length, 50);
  assert.ok(first.nextCursor);
  const second = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(second.bookingRequests.length, 3);
  assert.equal(second.nextCursor, null);
  await read(
    await call(
      `/admin/booking-requests?status=accepted&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await read(
    await call(
      `/booking-requests/mine?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  const mine = await read(
    await call(
      "/booking-requests/mine?limit=1",
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.ok(mine.nextCursor);
  await read(
    await call(
      `/booking-requests/mine?cursor=${encodeURIComponent(mine.nextCursor)}`,
      "GET",
      undefined,
      otherCustomerCookie,
    ),
    400,
  );

  const actual = [...first.bookingRequests, ...second.bookingRequests].map(
    (row: any) => row.id,
  );

  assert.equal(new Set(actual).size, 53);
  assert.deepEqual(actual, expected);
  const removedId = first.bookingRequests.at(-1).id;
  await pool.query("DELETE FROM event_days WHERE booking_request_id = $1", [
    removedId,
  ]);
  await pool.query(
    "DELETE FROM audit_events WHERE entity_type = 'booking_request' AND entity_id = $1",
    [removedId],
  );
  await pool.query("DELETE FROM booking_requests WHERE id = $1", [removedId]);
  const afterDeletion = await read(
    await call(
      `${base}&cursor=${first.nextCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    afterDeletion.bookingRequests.map((row: any) => row.id),
    second.bookingRequests.map((row: any) => row.id),
  );
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2097-05&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(calendar.dailyCounts, [
    { preferredDate: "2097-05-11", count: 52 },
    { preferredDate: "2097-05-12", count: 52 },
  ]);
  const unrequested = await read(
    await call(
      "/admin/booking-requests?preferredDate=2097-05-10",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(unrequested.bookingRequests.length, 0);
});

async function createDatesBooking(
  dates = ["2099-12-05", "2099-12-07", "2099-12-08"],
  timeZone = "Asia/Manila",
) {
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: `dates-${randomUUID()}`,
      name: `Dates fixture ${randomUUID()}`,
      max_guests: 100,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          requestedDays: dates.map((date) => ({ date, packageId: pkg.id })),
          timeZone,
          contactName: "Customer",
          phoneNumber: "09123456789",
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
}

test("status history is bounded, ordered, scoped, and authorized", async () => {
  const booking = await createDatesBooking(["2099-12-05"]);
  const other = await createDatesBooking(["2099-12-06"]);
  await pool.query(
    `INSERT INTO booking_request_status_history (booking_request_id, status, changed_by, reason, created_at)
    SELECT $1, 'needs_details', $2, 'History ' || n, '2050-01-01T00:00:00Z'::timestamptz + (n / 2) * interval '1 microsecond' FROM generate_series(1, 52) n`,
    [booking.id, customerId],
  );

  const expected = (
    await pool.query(
      "SELECT id FROM booking_request_status_history WHERE booking_request_id=$1 ORDER BY created_at, id",
      [booking.id],
    )
  ).rows.map((row) => row.id);

  const path = `/booking-requests/${booking.id}/status-history`;

  const adminPath = (id: string) =>
    `/admin/booking-requests/${id}/status-history`;

  await read(await call(path), 401);
  await read(await call(path, "GET", undefined, otherCustomerCookie), 404);
  await read(
    await call(
      `${adminPath(booking.id)}?order=newest`,
      "GET",
      undefined,
      customerCookie,
    ),
    403,
  );
  await read(
    await call(
      `/booking-requests/${randomUUID()}/status-history`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  await read(
    await call(`${path}?limit=51`, "GET", undefined, customerCookie),
    400,
  );
  await read(
    await call(`${path}?cursor=invalid`, "GET", undefined, customerCookie),
    400,
  );
  const firstResponse = await call(path, "GET", undefined, customerCookie);
  assert.equal(firstResponse.headers.get("cache-control"), "private, no-store");
  const first = await read(firstResponse, 200);
  assert.equal(first.history.length, 15);
  assert.ok(first.nextCursor);
  const customerWithOrder = await read(
    await call(`${path}?order=newest`, "GET", undefined, customerCookie),
    200,
  );
  assert.deepEqual(customerWithOrder, first);
  const forged = JSON.parse(
    Buffer.from(first.nextCursor, "base64url").toString("utf8"),
  );
  forged.position.createdAt = "0000-01-01T00:00:00.000001Z";
  const forgedCursor = Buffer.from(JSON.stringify(forged)).toString(
    "base64url",
  );
  await read(
    await call(
      `${path}?cursor=${forgedCursor}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  const second = await read(
    await call(
      `${path}?limit=50&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    [...first.history, ...second.history].map(
      (item: { id: string }) => item.id,
    ),
    expected,
  );
  const adminHistory = await read(
    await call(
      `${adminPath(booking.id)}?limit=50`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(
    adminHistory.history.map((item: { id: string }) => item.id),
    expected.slice(0, 50),
  );
  await read(
    await call(
      `${adminPath(booking.id)}?order=invalid`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  const newestFirst = await read(
    await call(
      `${adminPath(booking.id)}?order=newest&limit=4`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(newestFirst.history.length, 4);
  assert.ok(newestFirst.nextCursor);
  const newestCursor = encodeURIComponent(newestFirst.nextCursor);
  const newestRest = await read(
    await call(
      `${adminPath(booking.id)}?order=newest&limit=50&cursor=${newestCursor}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.equal(newestRest.nextCursor, null);
  assert.deepEqual(
    [...newestFirst.history, ...newestRest.history].map(
      (item: { id: string }) => item.id,
    ),
    [...expected].reverse(),
  );

  for (const wrongScopePath of [
    `${adminPath(booking.id)}?cursor=${newestCursor}`,
    `${adminPath(other.id)}?order=newest&cursor=${newestCursor}`,
    `${adminPath(booking.id)}?order=newest&cursor=${encodeURIComponent(adminHistory.nextCursor)}`,
  ]) {
    await read(await call(wrongScopePath, "GET", undefined, adminCookie), 400);
  }

  await read(
    await call(
      `/booking-requests/${other.id}/status-history?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    400,
  );
  await read(
    await call(
      `${adminPath(booking.id)}?cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await pool.query("DELETE FROM booking_request_status_history WHERE id=$1", [
    first.history.at(-1).id,
  ]);
  const afterDelete = await read(
    await call(
      `${path}?limit=50&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    afterDelete.history.map((item: { id: string }) => item.id),
    second.history.map((item: { id: string }) => item.id),
  );
  await pool.query(
    "DELETE FROM event_days WHERE booking_request_id = ANY($1::uuid[])",
    [[booking.id, other.id]],
  );
  await pool.query("DELETE FROM booking_requests WHERE id = ANY($1::uuid[])", [
    [booking.id, other.id],
  ]);
});

const timesPath = (
  booking: { id: string; eventDays: { id: string; date: string }[] },
  date: string,
) => {
  const day = booking.eventDays.find((item) => item.date === date);

  return `/booking-requests/${booking.id}/requested-days/${day?.id ?? randomUUID()}/times`;
};

const sampleTimes = {
  startsAt: "2099-12-05T23:00:00+08:00",
  endsAt: "2099-12-06T02:00:00+08:00",
};

test("nonconsecutive dates create atomically in order, appear on every calendar day and preserve conversation policy", async () => {
  const booking = await createDatesBooking([
    "2099-12-08",
    "2099-12-05",
    "2099-12-07",
  ]);
  assert.deepEqual(
    booking.eventDays.map((day: { date: string }) => day.date),
    ["2099-12-05", "2099-12-07", "2099-12-08"],
  );
  assert.equal(
    (
      await read(
        await call(
          `/booking-requests/${booking.id}/status-history`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).history.length,
    1,
  );
  const conversation = await pool.query(
    "SELECT id FROM conversations WHERE booking_request_id=$1",
    [booking.id],
  );
  assert.equal(conversation.rowCount, 1);
  const calendar = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );

  for (const date of ["2099-12-05", "2099-12-07", "2099-12-08"]) {
    assert.ok(
      calendar.dailyCounts.some(
        (day: { preferredDate: string; count: number }) =>
          day.preferredDate === date && day.count >= 1,
      ),
    );
    const page = await read(
      await call(
        `/admin/booking-requests?preferredDate=${date}&status=under_review&limit=1`,
        "GET",
        undefined,
        adminCookie,
      ),
      200,
    );
    assert.equal(page.bookingRequests[0].id, booking.id);
  }

  const absent = await read(
    await call(
      "/admin/booking-requests?preferredDate=2099-12-06",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.ok(
    !absent.bookingRequests.some((r: { id: string }) => r.id === booking.id),
  );
  const saved = (
    await read(
      await call(
        timesPath(booking, "2099-12-05"),
        "PATCH",
        { ...sampleTimes, expectedUpdatedAt: booking.updatedAt },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(
    (
      await pool.query(
        "SELECT event_date::text AS day, starts_at, ends_at, status FROM event_days WHERE booking_request_id=$1 ORDER BY event_date",
        [booking.id],
      )
    ).rows,
    [
      {
        day: "2099-12-05",
        starts_at: new Date(sampleTimes.startsAt),
        ends_at: new Date(sampleTimes.endsAt),
        status: "requested",
      },
      {
        day: "2099-12-07",
        starts_at: null,
        ends_at: null,
        status: "requested",
      },
      {
        day: "2099-12-08",
        starts_at: null,
        ends_at: null,
        status: "requested",
      },
    ],
  );
  await read(
    await call(
      `/admin/booking-requests/${booking.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    200,
  );
  const filtered = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=under_review",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(filtered.dailyCounts, []);
  const accepted = await read(
    await call(
      "/admin/booking-requests/calendar?month=2099-12&status=accepted",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(accepted.dailyCounts, [
    { preferredDate: "2099-12-05", count: 1 },
    { preferredDate: "2099-12-07", count: 1 },
    { preferredDate: "2099-12-08", count: 1 },
  ]);
});

test("owner saves independent per-day times with exact revisions; roles, state and invalid ranges reject without writes", async () => {
  const booking = await createDatesBooking();
  const path = timesPath(booking, "2099-12-05"),
    input = { ...sampleTimes, expectedUpdatedAt: booking.updatedAt };
  await read(await call(path, "PATCH", input), 401);
  await read(await call(path, "PATCH", input, superAdminCookie), 403);
  await read(await call(path, "PATCH", input, adminCookie), 404);
  await read(await call(path, "PATCH", input, otherCustomerCookie), 404);

  for (const invalid of [
    { endsAt: undefined },
    { endsAt: sampleTimes.startsAt },
    { startsAt: "2099-12-04T23:00:00+08:00" },
    { endsAt: "2099-12-04T02:00:00+08:00" },
    { eventDayId: randomUUID() },
  ])
    await read(
      await call(path, "PATCH", { ...input, ...invalid }, customerCookie),
      400,
    );

  await read(
    await call(
      timesPath(booking, "2099-12-06"),
      "PATCH",
      input,
      customerCookie,
    ),
    404,
  );
  assert.deepEqual(
    (
      await read(
        await call(
          `/booking-requests/${booking.id}`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      )
    ).bookingRequest,
    booking,
  );
  // A real database microsecond revision must survive DTO serialization and stale comparison.
  await pool.query(
    "UPDATE booking_requests SET updated_at='2090-01-01T00:00:00.123456Z' WHERE id=$1",
    [booking.id],
  );
  const revision = (
    await read(
      await call(
        `/booking-requests/${booking.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest.updatedAt;
  assert.equal(revision, "2090-01-01T00:00:00.123456Z");
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: "2090-01-01T00:00:00.123Z" },
      customerCookie,
    ),
    409,
  );
  const saved = (
    await read(
      await call(
        path,
        "PATCH",
        { ...input, expectedUpdatedAt: revision },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.notEqual(saved.updatedAt, revision);
  assert.equal(saved.eventDays[0].id, booking.eventDays[0].id);
  assert.equal(saved.eventDays[0].startsAt, "2099-12-05T15:00:00.000Z");
  assert.equal(saved.eventDays[0].endsAt, "2099-12-05T18:00:00.000Z");
  assert.equal(saved.eventDays[0].endDate, "2099-12-06");
  assert.equal(saved.eventDays[1].startsAt, null);
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: revision },
      customerCookie,
    ),
    409,
  );
  const second = (
    await read(
      await call(
        timesPath(booking, "2099-12-07"),
        "PATCH",
        {
          startsAt: "2099-12-07T10:00:00+08:00",
          endsAt: "2099-12-07T12:00:00+08:00",
          expectedUpdatedAt: saved.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.deepEqual(second.eventDays[0], saved.eventDays[0]);
  assert.equal(second.eventDays[2].startsAt, null);
  const complete = (
    await read(
      await call(
        timesPath(booking, "2099-12-08"),
        "PATCH",
        {
          startsAt: "2099-12-08T09:00:00+08:00",
          endsAt: "2099-12-08T10:30:00+08:00",
          expectedUpdatedAt: second.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  // Three hours overnight, two on the 7th, and ninety minutes on the 8th.
  const needs = (
    await read(
      await call(
        `/admin/booking-requests/${booking.id}/status`,
        "PATCH",
        { status: "needs_details", reason: "Details" },
        adminCookie,
      ),
      200,
    )
  ).bookingRequest;
  await read(
    await call(
      path,
      "PATCH",
      { ...input, expectedUpdatedAt: complete.updatedAt },
      customerCookie,
    ),
    409,
  );
  const editable = (
    await read(
      await call(
        path,
        "PATCH",
        {
          ...input,
          endsAt: "2099-12-07T02:00:00+08:00",
          expectedUpdatedAt: needs.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(editable.status, "needs_details");
  assert.equal(editable.eventDays[0].endDate, "2099-12-07");

  for (const status of ["declined", "cancelled"]) {
    const terminal = await createDatesBooking();
    const result = (
      await read(
        await call(
          `/admin/booking-requests/${terminal.id}/status`,
          "PATCH",
          { status, reason: "Terminal" },
          adminCookie,
        ),
        200,
      )
    ).bookingRequest;
    await read(
      await call(
        timesPath(terminal, "2099-12-05"),
        "PATCH",
        { ...input, expectedUpdatedAt: result.updatedAt },
        customerCookie,
      ),
      409,
    );
  }
});

test("repeated DST local times are rejected while unambiguous offset and overnight times persist", async () => {
  const booking = await createDatesBooking(["2027-11-07"], "America/New_York");
  const path = timesPath(booking, "2027-11-07");

  for (const startsAt of [
    "2027-11-07T01:30:00-04:00",
    "2027-11-07T01:30:00-05:00",
  ])
    await read(
      await call(
        path,
        "PATCH",
        {
          startsAt,
          endsAt: "2027-11-07T03:00:00-05:00",
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
      400,
    );

  const saved = (
    await read(
      await call(
        path,
        "PATCH",
        {
          startsAt: "2027-11-07T03:00:00-05:00",
          endsAt: "2027-11-08T01:00:00-05:00",
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(saved.eventDays[0].startsAt, "2027-11-07T08:00:00.000Z");
  assert.equal(saved.eventDays[0].endDate, "2027-11-08");
});

test("concurrent per-day saves reject one stale writer and retain every other entry", async () => {
  const booking = await createDatesBooking();

  const results = await Promise.all(
    ["2099-12-05", "2099-12-07"].map((date) =>
      call(
        timesPath(booking, date),
        "PATCH",
        {
          startsAt: `${date}T10:00:00+08:00`,
          endsAt: `${date}T12:00:00+08:00`,
          expectedUpdatedAt: booking.updatedAt,
        },
        customerCookie,
      ),
    ),
  );

  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const saved = (
    await read(
      await call(
        `/booking-requests/${booking.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(
    saved.eventDays.filter(
      (day: { startsAt: string | null }) => day.startsAt !== null,
    ).length,
    1,
  );
});

test("manual requests reject missing and flexible dates without writes", async () => {
  for (const requested of [
    { requestedDays: [] },
    {
      requestedDays: [{ date: "2099-05-01" }],
      dateFlexible: true,
      datePreference: "Any weekend",
    },
    { requestedDays: [{}] },
  ]) {
    const submissionKey = randomUUID();
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          submissionKey,
          eventType: "Reunion",
          timeZone: "Asia/Manila",
          contactName: "Customer",
          phoneNumber: "09123456789",
          ...requested,
        },
        customerCookie,
      ),
      400,
    );
    const result = await pool.query(
      "SELECT id FROM booking_requests WHERE submission_key = $1",
      [submissionKey],
    );
    assert.equal(result.rowCount, 0);
  }
});

test("customer directory searches and pages customers while keeping population statistics", async () => {
  const marker = `directory-${randomUUID()}`;
  const created = await pool.query(
    `INSERT INTO users(email,display_name,role,password_hash)
    SELECT $1 || n || '@example.test', 'Directory ' || lpad(n::text, 3, '0'), 'customer', 'unused'
    FROM generate_series(1, 18) n RETURNING id`,
    [marker],
  );
  await pool.query(
    "INSERT INTO users(email,display_name,role,password_hash) VALUES ($1, 'Directory admin', 'admin', 'unused')",
    [`${marker}-admin@example.test`],
  );
  const base = `/admin/users?search=${marker}&limit=7`;
  const first = await read(
    await call(base, "GET", undefined, adminCookie),
    200,
  );
  const second = await read(
    await call(
      `${base}&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  const third = await read(
    await call(
      `${base}&cursor=${encodeURIComponent(second.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  const rows = [...first.customers, ...second.customers, ...third.customers];
  assert.equal(rows.length, 18);
  assert.equal(new Set(rows.map((row: any) => row.id)).size, 18);
  assert.deepEqual(
    rows.map((row: any) => row.displayName),
    [...rows.map((row: any) => row.displayName)].sort(),
  );
  assert.ok(
    rows.every((row: any) => row.role === "customer" && !("staffRole" in row)),
  );
  assert.equal("staff" in first, false);
  assert.deepEqual(Object.keys(first.stats).sort(), [
    "customerJoined",
    "customerTotal",
  ]);
  assert.ok(first.stats.customerTotal >= created.rows.length);
  assert.deepEqual(first.stats, second.stats);
  assert.equal(third.nextCursor, null);
  await read(
    await call(
      `/admin/users?search=other&cursor=${encodeURIComponent(first.nextCursor)}`,
      "GET",
      undefined,
      adminCookie,
    ),
    400,
  );
  await read(await call(base, "GET", undefined, customerCookie), 403);
});

test("general conversation submits once and failed linking rolls back all intake writes", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Conversation package",
      slug: "conversation-package",
      max_guests: 100,
      price: 150_000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    requestedDays: [{ date: "2099-04-01", packageId: pkg.id }],
  };
  const thread = await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      ai_enabled: false,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await db
    .insertInto("messages")
    .values({
      conversation_id: thread.id,
      sender_id: customerId,
      sender_role: "customer",
      body: "Preserve this",
    })
    .execute();
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, conversationId: thread.id },
      otherCustomerCookie,
    ),
    409,
  );

  const attempts = await Promise.all(
    [1, 2].map(() =>
      call(
        "/booking-requests",
        "POST",
        { ...input, conversationId: thread.id },
        customerCookie,
      ),
    ),
  );

  for (const response of attempts)
    assert.equal(response.status, 201, await response.clone().text());

  const receipts = await Promise.all(
    attempts.map((response) => response.json()),
  );

  assert.equal(receipts[0].bookingRequest.id, receipts[1].bookingRequest.id);
  const created = receipts[0].bookingRequest;
  assert.equal(created.eventDays[0].packageId, pkg.id);
  const linked = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", thread.id)
    .executeTakeFirstOrThrow();
  assert.equal(linked.booking_request_id, created.id);
  assert.equal(linked.ai_enabled, false);
  assert.equal(
    (
      await pool.query("select id from messages where conversation_id=$1", [
        thread.id,
      ])
    ).rowCount,
    1,
  );
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, submissionKey: randomUUID(), conversationId: thread.id },
      customerCookie,
    ),
    409,
  );
  const unbound = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, customer_id: customerId })
    .returning("id")
    .executeTakeFirstOrThrow();
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({ token_hash: randomUUID() })
    .returning("id")
    .executeTakeFirstOrThrow();
  const guestThread = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, guest_identity_id: guest.id })
    .returning("id")
    .executeTakeFirstOrThrow();
  await read(
    await call(
      "/booking-requests",
      "POST",
      { ...input, submissionKey: randomUUID(), conversationId: guestThread.id },
      customerCookie,
    ),
    409,
  );
  const rollbackService = await db
    .insertInto("services")
    .values({
      name: "Rehearsal host",
      slug: "rollback-rehearsal-host",
      description: "Fixture",
      base_price_minor: "40000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const counts = async () =>
    (
      await pool.query(`select
    (select count(*) from booking_requests) as requests,
    (select count(*) from event_days) as days,
    (select count(*) from event_days_services) as services,
    (select count(*) from booking_request_status_history) as history,
    (select count(*) from audit_events where entity_type='booking_request') as audits`)
    ).rows[0];

  const before = await counts();
  await pool.query(
    "CREATE FUNCTION reject_booking_link_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.booking_request_id IS NOT NULL THEN RAISE EXCEPTION 'test link failure'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER reject_booking_link_test BEFORE UPDATE OF booking_request_id ON conversations FOR EACH ROW EXECUTE FUNCTION reject_booking_link_test()",
  );

  try {
    const response = await call(
      "/booking-requests",
      "POST",
      {
        ...input,
        submissionKey: randomUUID(),
        conversationId: unbound.id,
        requestedDays: [
          {
            date: "2099-04-01",
            services: [{ serviceId: rollbackService.id, requestedHours: 2 }],
          },
        ],
      },
      customerCookie,
    );
    assert.equal(response.status, 500);
    assert.deepEqual(await counts(), before);
    assert.equal(
      (
        await pool.query(
          "select booking_request_id from conversations where id=$1",
          [unbound.id],
        )
      ).rows[0].booking_request_id,
      null,
    );
  } finally {
    await pool.query("DROP TRIGGER reject_booking_link_test ON conversations");
    await pool.query("DROP FUNCTION reject_booking_link_test()");
  }
});

test("AC-06: direct booking refuses disabled package service extras and maximum overruns", async () => {
  const service = await db
    .insertInto("services")
    .values({
      name: "AC06 catering",
      slug: `ac06-${randomUUID()}`,
      description: "Coverage",
      pricing_mode: "base_excess",
      base_price_minor: "10000",
      included_pax: 20,
      included_minutes: 120,
      extra_hour_rate_minor: "1000",
      maximum_minutes: 240,
      extra_pax_rate_minor: "100",
      maximum_pax: 80,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "AC06 package",
      slug: `ac06-${randomUUID()}`,
      max_guests: 30,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("package_services")
    .values({
      organizer_id: testOrganizerId,
      package_id: pkg.id,
      service_id: service.id,
      included_pax: 30,
      included_minutes: 120,
      allow_extra_guests: false,
      extra_pax_rate_minor: null,
      allow_extra_hours: false,
      extra_hour_rate_minor: null,
      sort_order: 0,
    })
    .execute();
  for (const choice of [
    { requestedPax: 31 },
    { requestedPax: 81 },
    { requestedHours: 3 },
    { requestedHours: 5 },
  ]) {
    const submissionKey = randomUUID();
    const response = await call(
      "/booking-requests",
      "POST",
      {
        submissionKey,
        eventType: "Wedding",
        timeZone: "Asia/Manila",
        contactName: "Customer",
        phoneNumber: "09123456789",
        requestedDays: [
          {
            date: "2099-04-01",
            packageId: pkg.id,
            services: [{ serviceId: service.id, ...choice }],
          },
        ],
      },
      customerCookie,
    );
    await read(response, 400);
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key=$1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }
});

test("manual daily service selections validate and persist atomically", async () => {
  const services = await db
    .insertInto("services")
    .values([
      {
        slug: "manual-daily-fixed",
        name: "Fixed",
        description: "Fixture",
        base_price_minor: "100000",
      },
      {
        slug: "manual-daily-hourly",
        name: "Hourly",
        description: "Fixture",
        base_price_minor: "30000",
      },
    ])
    .returningAll()
    .execute();
  const [fixed, hourly] = services;
  assert.ok(fixed && hourly);
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "manual-daily-package",
      name: "Daily package",
      max_guests: 50,
      price: 1000,
      contents: JSON.stringify({
        inclusions: [],
        exclusions: [],
      }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("package_services")
    .values({
      organizer_id: testOrganizerId,
      package_id: pkg.id,
      service_id: fixed.id,
      included_pax: null,
      included_minutes: null,
      allow_extra_guests: false,
      extra_pax_rate_minor: null,
      allow_extra_hours: false,
      extra_hour_rate_minor: null,
      sort_order: 0,
    })
    .execute();
  const base = {
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
  };

  for (const dayServices of [
    [{ serviceId: fixed.id, requestedHours: 0 }],
    [{ serviceId: fixed.id }, { serviceId: fixed.id }],
    [{ customName: "Host" }],
  ]) {
    const submissionKey = randomUUID();
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          ...base,
          submissionKey,
          requestedDays: [{ date: "2099-04-01", services: dayServices }],
        },
        customerCookie,
      ),
      400,
    );
    assert.equal(
      (
        await pool.query(
          "select id from booking_requests where submission_key=$1",
          [submissionKey],
        )
      ).rowCount,
      0,
    );
  }

  const badKey = randomUUID();
  await read(
    await call(
      "/booking-requests",
      "POST",
      {
        ...base,
        submissionKey: badKey,
        requestedDays: [
          {
            date: "2099-04-01",
            services: [{ serviceId: fixed.id }, { serviceId: randomUUID() }],
          },
        ],
      },
      customerCookie,
    ),
    409,
  );
  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key=$1",
        [badKey],
      )
    ).rowCount,
    0,
  );
  const submissionKey = randomUUID();
  const input = {
    ...base,
    submissionKey,
    requestedDays: [
      {
        date: "2099-04-02",
        services: [{ serviceId: fixed.id, requestedHours: 3 }],
      },
      {
        date: "2099-04-01",
        packageId: pkg.id,
        services: [
          { serviceId: fixed.id, requestedHours: 2 },
          { serviceId: hourly.id, requestedHours: 1 },
        ],
      },
    ],
  };
  const created = (
    await read(
      await call("/booking-requests", "POST", input, customerCookie),
      201,
    )
  ).bookingRequest;
  assert.equal(
    (
      await read(
        await call("/booking-requests", "POST", input, customerCookie),
        201,
      )
    ).bookingRequest.id,
    created.id,
  );
  assert.equal(
    created.eventDays[0].services.find(
      (item: { serviceId: string }) => item.serviceId === fixed.id,
    ).included,
    true,
  );
  assert.equal(
    created.eventDays[1].services.find(
      (item: { serviceId: string }) => item.serviceId === fixed.id,
    ).included,
    false,
  );
  const rows = await pool.query(
    `select d.event_date::text as date, s.service_id, s.requested_hours::text as hours, s.added_by
    from event_days d join event_days_services s on s.event_day_id=d.id
    where d.booking_request_id=$1 order by d.event_date, s.service_id`,
    [created.id],
  );
  assert.equal(rows.rowCount, 3);
  assert.deepEqual(
    rows.rows
      .filter(({ service_id }) => service_id === fixed.id)
      .map(({ date, hours }) => [date, hours]),
    [
      ["2099-04-01", "2"],
      ["2099-04-02", "3"],
    ],
  );
  assert.ok(rows.rows.every(({ added_by }) => added_by === "customer"));
  await db
    .updateTable("services")
    .set({ name: "Repriced service", base_price_minor: "99900" })
    .where("id", "=", hourly.id)
    .execute();
  const current = (
    await read(
      await call(
        `/booking-requests/${created.id}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;
  assert.equal(
    current.eventDays[0].services.find(
      (item: { serviceId: string }) => item.serviceId === hourly.id,
    ).name,
    "Repriced service",
  );
});

test("conversational intake preserves partial corrections and rechecks public catalog rows", async () => {
  const { applyBookingDraftPatch, bookingDraftPatchSchema } =
    await import("@event-management/contracts/booking-draft");
  const { resolveBookingDraft } =
    await import("../src/services/booking-requests/resolve-booking-draft.js");
  const service = await db
    .insertInto("services")
    .values({
      slug: "draft-included",
      name: "Draft fixture service",
      description: "Fixture",
      base_price_minor: "10000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const service2 = await db
    .insertInto("services")
    .values({
      slug: "draft-included-second",
      name: "Draft fixture service two",
      description: "Fixture",
      base_price_minor: "10000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "draft-selection",
      name: "Draft fixture package",
      max_guests: 10,
      price: 2345,
      contents: JSON.stringify({
        inclusions: [{ type: "service", service_id: service.id }],
        exclusions: [],
      }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const firstDayId = randomUUID();
  const secondDayId = randomUUID();
  const submissionKey = randomUUID();

  const initial = applyBookingDraftPatch(
    {},
    {
      eventType: "Birthday",
      upsertDays: [
        {
          eventDayId: firstDayId,
          date: "2099-09-06",
          packageId: pkg.id,
          guestCount: 20,
          services: [
            { serviceId: service.id, requestedHours: 3, notes: "Set up early" },
          ],
        },
        {
          eventDayId: secondDayId,
          date: "2099-09-04",
          guestCount: 8,
          services: [{ serviceId: service2.id }],
        },
      ].map(({ eventDayId: _id, ...day }) => day),
      budget: "PHP 5000 including extras",
      specialRequests: "Evening, accessible entrance",
    },
  );

  const incomplete = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, initial, false, undefined, submissionKey),
    );

  assert.deepEqual(incomplete.missingFields.sort(), [
    "contactName",
    "phoneNumber",
    "timeZone",
  ]);
  assert.equal(incomplete.createInput, null);
  const selectedId = initial.requestedDays![0]!.eventDayId;
  const fields = applyBookingDraftPatch(initial, {
    timeZone: "Asia/Manila",
    contactName: "Fixture Contact",
    phoneNumber: "00000000000",
    upsertDays: [
      {
        eventDayId: selectedId,
        services: [{ serviceId: service.id, requestedHours: 4 }],
      },
    ],
  });

  const result = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, fields, true, undefined, submissionKey),
    );

  assert.deepEqual(result.missingFields, []);
  assert.equal(result.days[0]!.selectedPackage?.price, 2345);
  assert.equal(
    result.days[0]!.selectedServices[0]!.name,
    "Draft fixture service",
  );
  assert.equal(result.days[0]!.selectedServices[0]!.requestedHours, 4);
  assert.equal(result.createInput?.requestedDays.length, 2);
  // A price change makes the reviewed catalog fingerprint stale.
  await db
    .updateTable("services")
    .set({ base_price_minor: "20000" })
    .where("id", "=", service.id)
    .execute();

  const repriced = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, fields, true, undefined, submissionKey),
    );

  assert.notEqual(repriced.catalogFingerprint, result.catalogFingerprint);
  await db
    .updateTable("packages")
    .set({ archived_at: new Date() })
    .where("id", "=", pkg.id)
    .execute();
  await db
    .updateTable("services")
    .set({ archived_at: new Date() })
    .where("id", "=", service.id)
    .execute();

  const stale = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, fields, true, undefined, submissionKey),
    );

  assert.equal(stale.createInput, null);
  assert.deepEqual(stale.missingFields, ["selections"]);
  const optional = applyBookingDraftPatch(fields, {
    upsertDays: [{ eventDayId: selectedId, packageId: null, services: [] }],
    budget: null,
  });

  const noPackage = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, optional, false, undefined, submissionKey),
    );

  assert.deepEqual(noPackage.missingFields, ["selections"]);
  assert.equal(noPackage.days[0]!.selectedPackage, null);
  assert.deepEqual(noPackage.days[0]!.selectedServices, []);
  assert.equal(optional.budget, undefined);

  const noDates = applyBookingDraftPatch(optional, {
    removeDayIds: optional.requestedDays!.map(({ eventDayId }) => eventDayId),
  });

  const undecided = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, noDates, false, undefined, submissionKey),
    );

  assert.equal(undecided.createInput, null);
  assert.ok(undecided.missingFields.includes("requestedDays"));

  for (const patch of [
    { dateIntent: "multi_day" },
    { upsertDays: [{ date: "2099-02-31" }] },
    { upsertDays: [{ services: [] }] },
    { timeZone: "invalid/zone" },
  ])
    assert.equal(bookingDraftPatchSchema.safeParse(patch).success, false);

  const past = applyBookingDraftPatch(noDates, {
    upsertDays: [{ date: "2000-01-01" }],
  });

  const invalid = await db
    .transaction()
    .execute((trx) =>
      resolveBookingDraft(trx, past, false, undefined, submissionKey),
    );

  assert.equal(invalid.createInput, null);
  assert.ok(invalid.missingFields.includes("requestedDays"));

  const {
    rows: [schema],
  } = await pool.query(
    "select to_regclass('public.conversation_booking_drafts') is null as single_table, relrowsecurity from pg_class where oid = 'public.booking_requests'::regclass",
  );
  assert.deepEqual(schema, { single_table: true, relrowsecurity: true });
});

test("a guest can resume a partial multi-day draft and correct dates without losing service notes", async () => {
  const { readBookingDraftData } =
    await import("../src/data/messages/booking-draft-guard.js");
  const { updateBookingDraftData } =
    await import("../src/data/messages/booking-draft-update.js");
  const { startToolCallData } =
    await import("../src/data/ai/start-tool-call.js");
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({ token_hash: randomUUID() })
    .returning("id")
    .executeTakeFirstOrThrow();
  const thread = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, guest_identity_id: guest.id })
    .returning(["id", "ai_version"])
    .executeTakeFirstOrThrow();

  async function edit(
    body: string,
    patch: BookingDraftPatch,
    expectedRevision: string | null,
  ) {
    const message = await db
      .insertInto("messages")
      .values({
        conversation_id: thread.id,
        sender_role: "customer",
        guest_origin: true,
        body,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const tool = await startToolCallData(db, {
      turnId: randomUUID(),
      toolCallId: randomUUID(),
      toolName: "updateBookingDraft",
      customerMessageId: message.id,
      input: patch,
    });
    const result = await updateBookingDraftData({
      db,
      callId: tool.id,
      patch,
      scope: {
        conversationId: thread.id,
        customerId: null,
        guestIdentityId: guest.id,
        customerMessageId: message.id,
        aiVersion: thread.ai_version,
        expectedRevision,
      },
    });
    assert.equal(result.status, "updated");
    const saved = await readBookingDraftData(db, thread.id);
    assert.ok(saved);

    return saved;
  }

  const service = await db
    .insertInto("services")
    .values({
      slug: `guest-music-${randomUUID()}`,
      name: "Acoustic duo",
      description: "Music",
      base_price_minor: "10000",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const first = await edit(
    "Two days, with music after dinner",
    {
      eventType: "Anniversary",
      specialRequests: "Step-free access",
    },
    null,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT id FROM event_days WHERE booking_request_id=$1",
        [first.id],
      )
    ).rowCount,
    0,
  );
  const dates = await edit(
    "July 11 and 13",
    {
      upsertDays: [
        {
          date: "2099-07-13",
          services: [
            { serviceId: service.id, requestedHours: 2, notes: "After dinner" },
          ],
        },
        { date: "2099-07-11" },
      ],
      timeZone: "Asia/Manila",
    },
    first.revision,
  );

  const changedDay = dates.fields.requestedDays!.find(
    ({ date }) => date === "2099-07-13",
  )!;

  const corrected = await edit(
    "Change July 13 to July 14",
    {
      upsertDays: [{ eventDayId: changedDay.eventDayId, date: "2099-07-14" }],
    },
    dates.revision,
  );
  assert.equal(corrected.id, first.id);

  const savedDay = corrected.fields.requestedDays!.find(
    ({ date }) => date === "2099-07-14",
  )!;

  assert.equal(savedDay.eventDayId, changedDay.eventDayId);
  assert.deepEqual(savedDay.services, [
    { serviceId: service.id, requestedHours: 2, notes: "After dinner" },
  ]);
  assert.equal(corrected.fields.specialRequests, "Step-free access");
  const rows = await pool.query(
    `SELECT d.id, d.event_date::text AS date, d.status, s.service_id, s.notes, b.submitted_at, b.customer_id
     FROM event_days d JOIN booking_requests b ON b.id=d.booking_request_id
     LEFT JOIN event_days_services s ON s.event_day_id=d.id WHERE b.id=$1 ORDER BY d.event_date`,
    [first.id],
  );
  assert.equal(rows.rowCount, 2);
  assert.deepEqual(
    rows.rows.map(({ date }) => date),
    ["2099-07-11", "2099-07-14"],
  );
  assert.equal(rows.rows[1].id, changedDay.eventDayId);
  assert.equal(rows.rows[1].service_id, service.id);
  assert.equal(rows.rows[1].notes, "After dinner");
  assert.equal(rows.rows[1].submitted_at, null);
  assert.equal(rows.rows[1].customer_id, null);
});

test("an unsubmitted request stays out of booking detail, management and calendar views", async () => {
  const draft = await db
    .insertInto("booking_requests")
    .values({
      customer_id: customerId,
      contact_name: "Unfinished",
      submitted_at: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days")
    .values({
      booking_request_id: draft.id,
      event_date: "2096-03-06",
      status: "requested",
    })
    .execute();
  const chat = await db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      booking_request_id: draft.id,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const { findConversationData } =
    await import("../src/data/messages/find-conversation.js");
  const displayed = await findConversationData(db, chat.id);
  assert.equal(displayed?.booking_request_id, null);
  const { ensureConversationData } =
    await import("../src/data/messages/ensure-conversation.js");
  const general = await ensureConversationData(db, customerId);
  assert.notEqual(general.id, chat.id);
  assert.equal(general.organizer_id, null);
  await read(
    await call(
      `/booking-requests/${draft.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${draft.id}`,
      "GET",
      undefined,
      adminCookie,
    ),
    404,
  );
  await read(
    await call(
      `/admin/booking-requests/${draft.id}/status`,
      "PATCH",
      { status: "accepted" },
      adminCookie,
    ),
    404,
  );
  const list = await read(
    await call(
      "/admin/booking-requests?preferredDate=2096-03-06",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(list.bookingRequests, []);
  const counts = await read(
    await call(
      "/admin/booking-requests/calendar?month=2096-03",
      "GET",
      undefined,
      adminCookie,
    ),
    200,
  );
  assert.deepEqual(counts.dailyCounts, []);
});

test("manual submission retains separate daily attendance and retries once", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Daily attendance package",
      slug: "daily-attendance-package",
      max_guests: 25,
      price: 150_000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Daily Customer",
    phoneNumber: "+639171234567",
    timeZone: "Asia/Manila",
    requestedDays: [
      { date: "2099-09-02", guestCount: 80, packageId: pkg.id },
      { date: "2099-09-01", guestCount: 30, packageId: pkg.id },
    ],
  };
  const first = await read(
    await call("/booking-requests", "POST", input, customerCookie),
    201,
  );
  const retry = await read(
    await call("/booking-requests", "POST", input, customerCookie),
    201,
  );
  assert.equal(retry.bookingRequest.id, first.bookingRequest.id);
  const evidence = await pool.query(
    `select a.action, a.organizer_id = b.organizer_id as organizer_matches,
      a.actor_id = b.customer_id as customer_matches,
      a.created_at = b.submitted_at as timestamp_matches
     from audit_events a join booking_requests b on b.id = a.entity_id
     where a.entity_type = 'booking_request' and b.id = $1
       and a.action like 'booking_request.submitted_%'`,
    [first.bookingRequest.id],
  );
  assert.deepEqual(evidence.rows, [
    {
      action: "booking_request.submitted_manual",
      organizer_matches: true,
      customer_matches: true,
      timestamp_matches: true,
    },
  ]);
  assert.equal(
    (
      await call(
        `/organizers/${testOrganizerId}/inquiries`,
        "POST",
        input,
        customerCookie,
      )
    ).status,
    409,
  );
  const result = await read(
    await call(
      `/booking-requests/${first.bookingRequest.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    result.bookingRequest.eventDays.map(
      ({ date, guestCount }: { date: string; guestCount: number }) => ({
        date,
        guestCount,
      }),
    ),
    [
      { date: "2099-09-01", guestCount: 30 },
      { date: "2099-09-02", guestCount: 80 },
    ],
  );
  const saved = await pool.query(
    "select event_date::text as date, guest_count from event_days where booking_request_id=$1 order by event_date",
    [first.bookingRequest.id],
  );
  assert.deepEqual(saved.rows, [
    { date: "2099-09-01", guest_count: 30 },
    { date: "2099-09-02", guest_count: 80 },
  ]);
  assert.equal(
    (
      await call(
        `/booking-requests/${first.bookingRequest.id}`,
        "GET",
        undefined,
        otherCustomerCookie,
      )
    ).status,
    404,
  );
});

for (const status of ["cancelled", "declined"] as const) {
  test(`admin marking a booking ${status} ends all requested days`, async () => {
    const pkg = await db
      .insertInto("packages")
      .values({
        name: `Reception for ${status} request`,
        slug: `reception-${status}`,
        max_guests: 100,
        price: 1000,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { bookingRequest } = await read(
      await call(
        "/booking-requests",
        "POST",
        {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          timeZone: "Asia/Manila",
          contactName: "Customer",
          phoneNumber: "09123456789",
          requestedDays: [
            { date: "2099-10-10", packageId: pkg.id },
            { date: "2099-10-11", packageId: pkg.id },
          ],
        },
        customerCookie,
      ),
      201,
    );
    const { bookingRequest: updated } = await read(
      await call(
        `/admin/booking-requests/${bookingRequest.id}/status`,
        "PATCH",
        { status, reason: "Plans changed" },
        adminCookie,
      ),
      200,
    );
    assert.equal(updated.status, status);
    assert.deepEqual(
      updated.eventDays.map(({ status }: { status: string }) => status),
      ["cancelled", "cancelled"],
    );
  });
}

test("customer day choices derive Manila end times and survive API and database read-back", async () => {
  const [includedVenue, separateVenue] = await db
    .insertInto("venues")
    .values([
      {
        name: "Package Hall",
        slug: "choices-package-hall",
        published_at: new Date(),
        max_guests: 90,
      },
      {
        name: "Separate Hall",
        slug: "choices-separate-hall",
        published_at: new Date(),
        included_minutes: 300,
        max_guests: 100,
        overtime_rate_minor: "125000",
      },
    ])
    .returningAll()
    .execute();
  assert.ok(includedVenue && separateVenue);
  const service = await db
    .insertInto("services")
    .values({
      name: "Dessert Bar",
      slug: "choices-dessert-bar",
      description: "Dessert service",
      pricing_mode: "base_excess",
      base_price_minor: "100000",
      included_pax: 50,
      extra_pax_rate_minor: "1000",
      maximum_pax: 120,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const hour = {
    id: "hour",
    label: "Additional hour",
    unit: "hour",
    priceMinor: 200000,
  };
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Five-hour package",
      slug: "choices-five-hours",
      max_guests: 50,
      duration_minutes: 300,
      price: 10000,
      venue_id: includedVenue.id,
      addons: JSON.stringify([
        hour,
        { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 10000 },
      ]),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("package_services")
    .values({
      organizer_id: testOrganizerId,
      package_id: pkg.id,
      service_id: service.id,
      included_pax: 50,
      included_minutes: null,
      allow_extra_guests: true,
      extra_pax_rate_minor: null,
      allow_extra_hours: false,
      extra_hour_rate_minor: null,
      sort_order: 0,
    })
    .execute();
  const day = {
    date: "2099-07-18",
    startsAt: "2099-07-18T14:00:00+08:00",
    endsAt: "2099-07-18T13:00:00+08:00",
    guestCount: 65,
    packageId: pkg.id,
    packageAddons: [{ addonId: hour.id, quantity: 2 }],
    venueId: separateVenue.id,
    venueMinutes: 420,
    services: [{ serviceId: service.id, requestedPax: 60 }],
  };
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    requestedDays: [
      day,
      {
        ...day,
        date: "2099-07-19",
        startsAt: "2099-07-19T22:00:00+08:00",
        venueId: includedVenue.id,
        services: [{ serviceId: service.id }],
      },
      {
        date: "2099-07-21",
        startsAt: "2099-07-21T14:00:00+08:00",
        services: [{ serviceId: service.id }],
      },
    ],
  };

  for (const packageAddons of [
    [{ addonId: "unknown", quantity: 2 }],
    [{ addonId: "guest", quantity: 15 }],
    [{ addonId: hour.id, quantity: 1.5 }],
  ]) {
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          ...input,
          requestedDays: [{ ...day, packageAddons }],
        },
        customerCookie,
      ),
      400,
    );
  }

  assert.equal(
    (
      await pool.query(
        "select id from booking_requests where submission_key = $1",
        [input.submissionKey],
      )
    ).rowCount,
    0,
  );

  const { bookingRequest } = await read(
    await call("/booking-requests", "POST", input, customerCookie),
    201,
  );
  const { bookingRequest: reopened } = await read(
    await call(
      `/booking-requests/${bookingRequest.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  const [first, overnight, servicesOnly] = reopened.eventDays;
  assert.equal(first.guestCount, 65);
  assert.equal(first.endsAt, "2099-07-18T13:00:00.000Z");
  assert.deepEqual(first.packageAddons, [{ ...hour, quantity: 2 }]);
  assert.equal(first.packageVenueId, includedVenue.id);
  assert.equal(first.packageVenueMaxGuests, 90);
  assert.equal(first.venueId, separateVenue.id);
  assert.equal(first.venueIsSeparate, true);
  assert.equal(first.venueExcessMinutes, 120);
  assert.equal(first.services[0].requestedPax, 60);
  assert.equal(first.services[0].includedPax, 50);
  assert.equal(overnight.endsAt, "2099-07-19T21:00:00.000Z");
  assert.equal(overnight.endDate, "2099-07-20");
  assert.equal(overnight.venueId, null);
  assert.equal(overnight.venueExcessMinutes, 0);
  assert.equal(overnight.services[0].requestedPax, null);
  assert.equal(servicesOnly.endsAt, null);
  const ownBooking = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          ...input,
          submissionKey: randomUUID(),
          requestedDays: [{ ...day, venueId: includedVenue.id }],
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
  const separateBooking = (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          ...input,
          submissionKey: randomUUID(),
          requestedDays: [day],
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;

  for (const [venueId, expectedIds] of [
    [includedVenue.id, [reopened.id, ownBooking.id]],
    [separateVenue.id, [reopened.id, separateBooking.id]],
  ] as const) {
    const page = await read(
      await call(
        `/booking-requests/mine?venueId=${venueId}&includeFilterOptions=true`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    );

    const ids = page.bookingRequests.map(({ id }: { id: string }) => id);

    assert.equal(ids.length, 2);
    assert.deepEqual(new Set(ids), new Set(expectedIds));
    assert.equal(
      page.filterOptions.venues.filter(
        ({ id }: { id: string }) => id === venueId,
      ).length,
      1,
    );
  }

  const saved = await pool.query(
    `select d.guest_count, d.ends_at, dp.addon_quantities, dv.excess_minutes, ds.requested_pax
     from event_days d
     left join event_days_package dp on dp.event_day_id=d.id
     left join event_days_venue dv on dv.event_day_id=d.id
     join event_days_services ds on ds.event_day_id=d.id
     where d.booking_request_id=$1 order by d.event_date`,
    [reopened.id],
  );
  assert.deepEqual(
    saved.rows.map((row) => ({
      ...row,
      ends_at: row.ends_at?.toISOString() ?? null,
    })),
    [
      {
        guest_count: 65,
        ends_at: first.endsAt,
        addon_quantities: day.packageAddons,
        excess_minutes: 120,
        requested_pax: 60,
      },
      {
        guest_count: 65,
        ends_at: overnight.endsAt,
        addon_quantities: day.packageAddons,
        excess_minutes: null,
        requested_pax: null,
      },
      {
        guest_count: null,
        ends_at: null,
        addon_quantities: null,
        excess_minutes: null,
        requested_pax: null,
      },
    ],
  );
});
