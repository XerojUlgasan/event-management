import {
  insertPackageFixture,
  insertServiceFixture,
  insertDayServiceFixture,
  insertVenueFixture,
  insertDayVenueFixture,
} from "./helpers/catalog-versions.js";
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
    await insertPackageFixture(db, {
      name: "Schedule package",
      slug: "schedule-package",
      max_guests: 100,
      price: 1000,
      published_at: new Date(),
    })
  ).id;
});
after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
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
          submissionKey: randomUUID(),
          eventType: "Wedding",
          requestedDays: dates.map((date) => ({
            date,
            packageId,
            guestCount: 10,
          })),
          timeZone: "Asia/Manila",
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

  const day = row.eventDays.find((day: { date: string }) => day.date === date);

  assert.ok(day);

  return (
    await read(
      await call(
        `/booking-requests/${id}/requested-days/${day.id}/times`,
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
    assert.ok(document.paths["/v1/admin/venues/lookup"].post);
    const lookup = await runtime.request("/v1/admin/venues/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "Cavite" }),
    });
    assert.equal(lookup.status, 401);
    assert.ok(document.paths["/v1/admin/venues/{id}/archive"].post);
    assert.equal(document.paths["/v1/admin/venues/{id}"].delete, undefined);

    for (const collection of ["packages", "services"]) {
      const listing = `/v1/admin/organizer-catalog/${collection}/{id}`;
      assert.ok(document.paths[listing].delete);
      assert.ok(document.paths[`${listing}/archive`].post);
      const denied = await runtime.request(
        `${listing.replace("{id}", "00000000-0000-4000-8000-000000000001")}/archive`,
        { method: "POST" },
      );
      assert.equal(denied.status, 401);
    }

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

test("missing dates are rejected and customers cannot schedule event days", async () => {
  await read(
    await call(
      "/booking-requests",
      "POST",
      {
        submissionKey: randomUUID(),
        eventType: "Wedding",
        requestedDays: [],
        timeZone: "Asia/Manila",
        contactName: "Test customer",
        phoneNumber: "09170000000",
      },
      customerCookie,
    ),
    400,
  );
  const inquiry = await booking(["2099-04-01"]);
  await read(
    await call(
      "/admin/event-days",
      "POST",
      {
        bookingRequestId: inquiry.id,
        day: "2099-04-01",
        startsAt: "2099-04-01T01:00:00Z",
        endsAt: "2099-04-01T02:00:00Z",
      },
      customerCookie,
    ),
    403,
  );
});

test("overnight times persist on the selected day without changing its sibling", async () => {
  const dates = ["2099-04-02", "2099-05-06"];
  const request = await booking(dates);
  const first = await saveTime(request.id, dates[0]!);
  const second = (
    await read(
      await call(
        `/booking-requests/${request.id}/requested-days/${first.eventDays[1].id}/times`,
        "PATCH",
        {
          startsAt: "2099-05-06T23:30:00+08:00",
          endsAt: "2099-05-07T01:00:00+08:00",
          expectedUpdatedAt: first.updatedAt,
        },
        customerCookie,
      ),
    )
  ).bookingRequest;
  assert.equal(second.eventDays.length, 2);
  assert.equal(second.eventDays[0].id, first.eventDays[0].id);
  assert.equal(second.eventDays[0].startsAt, first.eventDays[0].startsAt);
  assert.equal(second.eventDays[0].endsAt, first.eventDays[0].endsAt);
  assert.equal(second.eventDays[1].id, first.eventDays[1].id);
  assert.equal(second.eventDays[1].startsAt, "2099-05-06T15:30:00.000Z");
  assert.equal(second.eventDays[1].endsAt, "2099-05-06T17:00:00.000Z");
  assert.equal(second.eventDays[1].endDate, "2099-05-07");
  assert.deepEqual((await current(request.id)).eventDays, second.eventDays);
  assert.deepEqual(
    (await read(await call(`/admin/event-days?bookingRequestId=${request.id}`)))
      .eventDays,
    [],
  );
});

test("moving an event day copies service pax, package add-ons and venue excess", async () => {
  const inquiry = await booking(["2099-08-01"]);
  await accept(inquiry.id);

  const day = (
    await pool.query(
      "select id from event_days where booking_request_id = $1 order by event_date limit 1",
      [inquiry.id],
    )
  ).rows[0];
  assert.ok(day);

  // Moves only apply to scheduled days; confirmation normally schedules them
  // after quotation review, so the fixture schedules the day directly.
  await pool.query(
    `update event_days
     set status = 'scheduled',
       starts_at = '2099-08-01T01:00:00Z',
       ends_at = '2099-08-01T05:00:00Z'
     where id = $1`,
    [day.id],
  );

  const service = await insertServiceFixture(db, {
    name: "Move service",
    slug: `move-service-${randomUUID()}`,
    description: "Copied on reschedule",
    base_price_minor: "10000",
  });

  await insertDayServiceFixture(db, {
    event_day_id: day.id,
    service_id: service.id,
    requested_hours: 3,
    requested_pax: 42,
    added_by: "organizer",
  });

  const venue = await insertVenueFixture(db, {
    name: "Move venue",
    slug: `move-venue-${randomUUID()}`,
    included_minutes: 300,
  });
  await db
    .updateTable("event_days_package")
    .set({
      addon_quantities: JSON.stringify([{ addonId: "hour", quantity: 2 }]),
    })
    .where("event_day_id", "=", day.id)
    .execute();
  await insertDayVenueFixture(db, {
    event_day_id: day.id,
    venue_id: venue.id,
    added_by: "customer",
    excess_minutes: 120,
  });

  const moved = await read(
    await call(`/admin/event-days/${day.id}/move`, "POST", {
      day: "2099-08-03",
      startsAt: "2099-08-03T01:00:00Z",
      endsAt: "2099-08-03T05:00:00Z",
    }),
    200,
  );

  const replacement = moved.eventDay;
  assert.notEqual(replacement.id, day.id);

  const copied = await pool.query(
    `select requested_hours::text as hours, requested_pax
     from event_days_services where event_day_id = $1`,
    [replacement.id],
  );
  assert.equal(copied.rows.length, 1);
  assert.equal(Number(copied.rows[0].hours), 3);
  assert.equal(copied.rows[0].requested_pax, 42);

  const choices = await pool.query(
    `select dp.addon_quantities, dv.excess_minutes from event_days_package dp
     join event_days_venue dv using (event_day_id) where dp.event_day_id = $1`,
    [replacement.id],
  );
  assert.deepEqual(choices.rows, [
    {
      addon_quantities: [{ addonId: "hour", quantity: 2 }],
      excess_minutes: 120,
    },
  ]);

  const source = await pool.query(
    "select status from event_days where id = $1",
    [day.id],
  );
  assert.equal(source.rows[0].status, "moved");
});

test("admin move preserves a customer-provided venue on the replacement", async () => {
  const inquiry = await booking(["2099-09-01"]);
  await accept(inquiry.id);
  const source = (
    await pool.query("select id from event_days where booking_request_id=$1", [
      inquiry.id,
    ])
  ).rows[0];
  await pool.query(
    `update event_days set status='scheduled', starts_at='2099-09-01T01:00:00Z', ends_at='2099-09-01T05:00:00Z', venue_kind='customer_provided', customer_venue_name='Hotel', customer_venue_address='Main Street', customer_venue_instructions='Rear entrance' where id=$1`,
    [source.id],
  );
  const moved = await read(
    await call(`/admin/event-days/${source.id}/move`, "POST", {
      day: "2099-09-03",
      startsAt: "2099-09-03T01:00:00Z",
      endsAt: "2099-09-03T05:00:00Z",
    }),
    200,
  );
  const rows = await pool.query(
    `select id, status, replacement_event_day_id, venue_kind, customer_venue_name, customer_venue_address, customer_venue_instructions from event_days where id=any($1::uuid[]) order by event_date`,
    [[source.id, moved.eventDay.id]],
  );
  assert.equal(rows.rows[0].replacement_event_day_id, moved.eventDay.id);

  for (const row of rows.rows) {
    assert.equal(row.venue_kind, "customer_provided");
    assert.equal(row.customer_venue_name, "Hotel");
    assert.equal(row.customer_venue_address, "Main Street");
    assert.equal(row.customer_venue_instructions, "Rear entrance");
  }
});

test("admin moves retain both catalog modes and customer-selected IDs", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const { moveEventDayService } =
    await import("../src/services/event-days/move-event-day.js");
  const f = await createIssue261Fixtures(db, pool);
  const booking = await f.booking("scheduled", "catalog");
  const { recordSubmissionAudit } =
    await import("./helpers/submitted-inquiry.js");
  await pool.query(
    "delete from audit_events where entity_type='booking_request' and entity_id=$1 and action='booking_request.submitted_storefront'",
    [booking.id],
  );
  await recordSubmissionAudit(pool, booking.id, "manual");

  const choices = async (id: string) => ({
    package: (
      await pool.query(
        "select package_id, package_version_id, added_by, addon_quantities from event_days_package where event_day_id=$1",
        [id],
      )
    ).rows,
    venue: (
      await pool.query(
        "select venue_id, venue_version_id, added_by, excess_minutes from event_days_venue where event_day_id=$1",
        [id],
      )
    ).rows,
    services: (
      await pool.query(
        "select service_id, service_version_id, added_by, requested_hours, requested_pax from event_days_services where event_day_id=$1 order by service_id",
        [id],
      )
    ).rows,
  });

  for (const [day, mode, date] of [
    [booking.first, "included", "2099-01-05"],
    [booking.second, "separate", "2099-01-06"],
  ] as const) {
    const originalChoices = await choices(day.id);
    assert.equal(originalChoices.services.length, 2);
    const moved = await moveEventDayService(db, day.id, {
      day: date,
      startsAt: `${date}T08:00:00Z`,
      endsAt: `${date}T12:00:00Z`,
    });
    const replacementId = moved.id;
    assert.notEqual(replacementId, day.id);
    const rows = await pool.query(
      "select id, booking_request_id, status, replacement_event_day_id, venue_kind from event_days where id=any($1::uuid[])",
      [[day.id, replacementId]],
    );

    const original = rows.rows.find((row) => row.id === day.id);

    const replacement = rows.rows.find((row) => row.id === replacementId);

    assert.equal(original.status, "moved");
    assert.equal(original.replacement_event_day_id, replacementId);
    assert.equal(original.venue_kind, mode);
    assert.equal(replacement.venue_kind, mode);
    assert.equal(replacement.booking_request_id, booking.id);
    assert.deepEqual(await choices(day.id), originalChoices);
    assert.deepEqual(await choices(replacementId), originalChoices);
  }
});
