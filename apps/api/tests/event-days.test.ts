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
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_days_test_${randomUUID().replaceAll("-", "")}`;

let admin: Pool, pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let adminCookie: string, customerCookie: string, packageId: string;
const schedulePath = "/admin/event-days/schedule-requested-days";

before(async () => {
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
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: "admin" | "customer") {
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

    return `em_session=${token}`;
  }
  adminCookie = await session("admin");
  customerCookie = await session("customer");
  packageId = (
    await db
      .insertInto("packages")
      .values({
        name: "Schedule package",
        slug: "schedule-package",
        max_guests: 100,
        price: 1000,
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
});
after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const remaining = await admin.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname = $1",
        [database],
      );

      if (remaining.rowCount === 0) break;

      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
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
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status = 200) {
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

async function booking(dates = ["2027-01-01", "2027-01-02"]) {
  return (
    await read(
      await call(
        "/booking-requests",
        "POST",
        {
          packageId,
          eventType: "Wedding",
          requestedDays: dates.map((date) => ({ date })),
          timeZone: "Asia/Manila",
          guestCount: 10,
          contactName: "Test customer",
          phoneNumber: "09170000000",
        },
        customerCookie,
      ),
      201,
    )
  ).bookingRequest;
}

async function current(id: string) {
  return (await read(await call(`/admin/booking-requests/${id}`)))
    .bookingRequest;
}

async function saveTime(id: string, date: string) {
  const row = await current(id);

  return (
    await read(
      await call(
        `/booking-requests/${id}/requested-days/${date}/times`,
        "PATCH",
        {
          startsAt: `${date}T01:00:00Z`,
          endsAt: `${date}T02:00:00Z`,
          expectedUpdatedAt: row.updatedAt,
        },
        customerCookie,
      ),
    )
  ).bookingRequest;
}

async function accept(id: string) {
  return (
    await read(
      await call(`/admin/booking-requests/${id}/status`, "PATCH", {
        status: "accepted",
      }),
    )
  ).bookingRequest;
}

test("dated plans stay requested until organizer confirmation", async () => {
  const inquiry = await booking();
  const timed = await saveTime(inquiry.id, "2027-01-01");
  const accepted = await accept(inquiry.id);
  assert.equal(accepted.status, "accepted");
  assert.deepEqual(
    accepted.eventDays.map((day: { id: string; status: string }) => [
      day.id,
      day.status,
    ]),
    timed.eventDays.map((day: { id: string }) => [day.id, "requested"]),
  );
  const retired = await call(schedulePath, "POST", {
    bookingRequestId: inquiry.id,
    expectedUpdatedAt: accepted.updatedAt,
  });
  assert.equal(retired.status, 404);
  assert.deepEqual(
    (await read(await call(`/admin/event-days?bookingRequestId=${inquiry.id}`)))
      .eventDays,
    [],
  );
});

test("Node and Edge expose catalog venues but no retired scheduling, staff or checklist routes", async () => {
  const { app: edgeApp } = await import("../src/edge/server.js");

  for (const runtime of [app, edgeApp]) {
    const document = await read(await runtime.request("/openapi.json"));

    for (const path of Object.keys(document.paths))
      assert.equal(
        /\/(?:event-days|staff)\/[^/]+\/venues|\/staff(?:\/|$)|\/checklist(?:\/|$)|apply-response-deadlines/.test(
          path,
        ),
        false,
        path,
      );

    assert.ok(document.paths["/v1/admin/venues"].get);
    assert.equal(document.paths[`/v1${schedulePath}`], undefined);

    for (const method of ["GET", "POST", "PATCH"]) {
      for (const path of [
        "/admin/event-days/00000000-0000-4000-8000-000000000001/checklist",
        "/admin/event-days/00000000-0000-4000-8000-000000000001/checklist/send",
      ]) {
        const response = await runtime.request(`/v1${path}`, {
          method,
          headers: { Cookie: adminCookie },
        });
        assert.equal(
          response.status,
          404,
          `${method} ${path}: ${await response.text()}`,
        );
      }
    }
  }

  for (const path of ["/venues", "/staff/event-days", "/staff/assignments"])
    assert.equal((await call(path)).status, 404);
});

test("manual schedules for undated requests enforce admin access and retain cancellation history", async () => {
  const dated = await booking(["2027-04-01"]);
  await accept(dated.id);
  const inquiry = await booking([]);
  await accept(inquiry.id);
  const input = {
    bookingRequestId: inquiry.id,
    day: "2027-04-01",
    startsAt: "2027-04-01T01:00:00Z",
    endsAt: "2027-04-01T02:00:00Z",
  };
  await read(
    await call("/admin/event-days", "POST", {
      ...input,
      bookingRequestId: dated.id,
    }),
    409,
  );
  await read(
    await call("/admin/event-days", "POST", input, customerCookie),
    403,
  );
  await read(
    await call("/admin/event-days", "POST", { ...input, day: "2027-04-02" }),
    400,
  );

  const [day, retry] = await Promise.all(
    [0, 1].map(
      async () =>
        (await read(await call("/admin/event-days", "POST", input), 201))
          .eventDay,
    ),
  );

  assert.equal(retry.id, day.id);
  assert.equal(day.status, "scheduled");
  const cancelled = (
    await read(await call(`/admin/event-days/${day.id}/cancel`, "POST"))
  ).eventDay;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(
    (await read(await call(`/admin/event-days?bookingRequestId=${inquiry.id}`)))
      .eventDays[0].status,
    "cancelled",
  );
  await read(await call(`/admin/event-days/${day.id}/cancel`, "POST"), 409);
});

test("duration sums complete intervals only and never counts gaps, replacements or an unknown date", async () => {
  const unknown = await booking([]);
  assert.equal(unknown.requestedDayCount, null);
  assert.equal(unknown.durationMode, null);
  assert.equal(unknown.durationHours, null);
  const dates = ["2099-04-02", "2099-05-06"];
  const request = await booking(dates);
  assert.equal(request.durationHours, null);
  const first = await saveTime(request.id, dates[0]!);
  assert.equal(first.durationHours, null);
  const second = await read(
    await call(
      `/booking-requests/${request.id}/requested-days/${dates[1]}/times`,
      "PATCH",
      {
        startsAt: "2099-05-06T23:30:00+08:00",
        endsAt: "2099-05-07T01:00:00+08:00",
        expectedUpdatedAt: first.updatedAt,
      },
      customerCookie,
    ),
  );
  assert.equal(second.bookingRequest.requestedDayCount, 2);
  assert.equal(second.bookingRequest.durationHours, 2.5);
  assert.equal((await current(request.id)).durationHours, 2.5);
  assert.deepEqual(
    (await read(await call(`/admin/event-days?bookingRequestId=${request.id}`)))
      .eventDays,
    [],
  );
});
