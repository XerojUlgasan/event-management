import {
  insertPackageFixture,
  insertVenueFixture,
  insertServiceFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
  insertDayServiceFixture,
  insertPackageServiceFixture,
  reviseServiceFixture,
  reviseVenueFixture,
} from "./helpers/catalog-versions.js";
import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import { serve } from "@hono/node-server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { sql } from "kysely";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import type { Status } from "../src/controllers/booking-requests/schemas.js";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";

const database = `em_day_changes_${randomUUID().replaceAll("-", "")}`;

const mine = "/booking-requests/mine/change-requests";

const cancel = { kind: "cancel", proposedDate: null };

const approve = { decision: "approve" as const };

const decline = { decision: "decline", declineReason: "  Unavailable  " };

const confirmMove = { ...approve, availabilityConfirmed: true };

let adminPool: Pool;
let pool: Pool;
let db: typeof import("../src/db/client.js").db;
let server: ReturnType<typeof serve>;
let edge: typeof import("../src/edge/server.js").app;
let origin: string;

before(async () => {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));

  adminPool = new Pool({ connectionString: url.href });
  await adminPool.query(`CREATE DATABASE "${database}"`);
  url.pathname = database;
  pool = new Pool({ connectionString: url.href });
  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const dir of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(new URL(`${dir.name}/migration.sql`, migrations), "utf8"),
    );
  }

  setTestConfig({ SUPABASE_DB_URL: url.href });
  ({ db } = await import("../src/db/client.js"));
  const { app } = await import("../src/app.js");
  ({ app: edge } = await import("../src/edge/server.js"));

  const address = await new Promise<AddressInfo>((resolve, reject) => {
    server = serve(
      { fetch: app.fetch, hostname: "127.0.0.1", port: 0 },
      resolve,
    );
    server.once("error", reject);
  });

  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );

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

async function call(
  path: string,
  cookie?: string,
  data?: unknown,
  useEdge = false,
) {
  const init = {
    method: data === undefined ? "GET" : "POST",
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(10_000),
  };

  return useEdge
    ? edge.request(`/v1${path}`, init)
    : fetch(`${origin}/v1${path}`, init);
}

async function json<T>(response: Response, expected: number): Promise<T> {
  assert.equal(response.status, expected, await response.clone().text());
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);

  return response.json();
}

const request = (response: Response, status: number) =>
  json<{ request: DayChangeRequest }>(response, status).then(
    (body) => body.request,
  );

const list = (response: Response) =>
  json<{ requests: DayChangeRequest[] }>(response, 200).then(
    (body) => body.requests,
  );

async function account(role: "admin" | "customer" = "customer") {
  const token = randomUUID();
  const { id } = await db
    .insertInto("users")
    .values({
      role,
      email: `${randomUUID()}@example.test`,
      password_hash: "unused",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: id,
      token_hash: hashSessionToken(token),
      expires_at: new Date(Date.now() + 3_600_000),
    })
    .execute();

  return { id, cookie: `em_session=${token}` };
}

async function organizer() {
  const slug = randomUUID();
  const { id } = await db
    .insertInto("organizers")
    .values({
      slug,
      name: "Change request test organizer",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await activateOrganizerSubscription(pool, id);
  const manager = await account("admin");
  await db
    .insertInto("organizer_memberships")
    .values({ organizer_id: id, user_id: manager.id, role: "admin" })
    .execute();

  return {
    id,
    queue: `/organizers/${slug}/change-requests`,
    manager: manager.cookie,
  };
}

async function fixture(
  start = "2027-03-14T04:30:00Z",
  end = "2027-03-14T08:30:00Z",
  date = "2027-03-13",
  otherStatus: "requested" | "scheduled" | "postponed" = "scheduled",
) {
  const owner = await account();
  const tenant = await organizer();
  const booking = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: tenant.id,
      customer_id: owner.id,
      contact_name: "Test customer",
      phone_number: "09170000000",
      event_type: "Wedding",
      time_zone: "America/New_York",
      submitted_at: new Date(),
      status: "accepted",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const day = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      status: "scheduled",
      event_date: date,
      starts_at: start,
      ends_at: end,
      guest_count: 25,
      setup: "Reception",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const other = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      status: otherStatus,
      event_date: "2027-03-11",
      starts_at: "2027-03-11T17:00:00Z",
      ends_at: "2027-03-11T18:00:00Z",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const pkg = await insertPackageFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Package",
    price: 1000,
    max_guests: 50,
    addons: JSON.stringify([
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 100000 },
    ]),
  });
  const venue = await insertVenueFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Venue",
    included_minutes: 300,
  });
  const service = await insertServiceFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Service",
    description: "Service",
  });

  await insertDayPackageFixture(db, {
    event_day_id: day.id,
    package_id: pkg.id,
    added_by: "customer",
    notes: "Package note",
    addon_quantities: JSON.stringify([{ addonId: "hour", quantity: 2 }]),
  });
  await insertDayVenueFixture(db, {
    event_day_id: day.id,
    venue_id: venue.id,
    added_by: "organizer",
    notes: "Venue note",
    excess_minutes: 120,
  });
  await insertDayServiceFixture(db, {
    event_day_id: day.id,
    service_id: service.id,
    added_by: "organizer",
    requested_hours: 3,
    requested_pax: 12,
    notes: "Service note",
  });

  return {
    ...tenant,
    booking: booking.id,
    customer: owner.cookie,
    customerId: owner.id,
    day: day.id,
    other: other.id,
    submit: `/booking-requests/${booking.id}/days/${day.id}/change-requests`,
    decision: (id: string) => `${tenant.queue}/${id}/decision`,
  };
}

test("scoped detail reads retain private venue history while lists stay brief", async () => {
  const f = await fixture();
  const stranger = await account();
  const otherTenant = await organizer();
  const privateVenue = {
    name: "Private hotel",
    address: "123 Private Road",
    instructions: "Side entrance",
  };
  const payload = {
    venueKind: "customer_provided",
    customerVenue: privateVenue,
    display: {
      before: {
        venueKind: "help_requested",
        venueId: null,
        name: null,
        customerVenue: null,
      },
      after: {
        venueKind: "customer_provided",
        venueId: null,
        name: privateVenue.name,
        customerVenue: privateVenue,
      },
    },
  };
  const { id } = await db
    .insertInto("event_day_change_requests")
    .values({
      booking_request_id: f.booking,
      event_day_id: f.day,
      source_day_updated_at: (await persistedDay(f.day)).updated_at,
      requested_by: f.customerId,
      kind: "venue_change",
      payload: JSON.stringify(payload),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const detailPath = `?requestId=${encodeURIComponent(id)}`;

  for (const [path, cookie] of [
    [mine, f.customer],
    [f.queue, f.manager],
  ] as const) {
    const summary = await list(await call(path, cookie));
    assert.equal(summary.length, 1);
    assert.equal(JSON.stringify(summary).includes(privateVenue.address), false);
    assert.equal(
      JSON.stringify(summary).includes(privateVenue.instructions),
      false,
    );
    const result = await json<{
      requests: Array<{ id: string; payload: unknown }>;
    }>(await call(`${path}${detailPath}`, cookie), 200);
    assert.equal(result.requests.length, 1);
    assert.equal(result.requests[0]?.id, id);
    assert.deepEqual(result.requests[0]?.payload, payload);
  }

  assert.deepEqual(
    await list(await call(`${mine}${detailPath}`, stranger.cookie)),
    [],
  );
  assert.deepEqual(
    await list(
      await call(`${otherTenant.queue}${detailPath}`, otherTenant.manager),
    ),
    [],
  );
  await json(await call(f.decision(id), f.manager, approve), 409);
  await json(
    await call(f.submit, f.customer, { kind: "venue_change", payload }),
    400,
  );
});

function persistedDay(id: string) {
  return db
    .selectFrom("event_days")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

/** Saved notifications for a booking, each with its email record and send job. */
async function notified(bookingId: string) {
  const { rows } = await pool.query<{
    type: string;
    payload: Record<string, unknown>;
  }>(
    `select n.type, n.payload from notifications n
      join notification_emails e on e.notification_id = n.id
      join background_jobs j on j.type = 'send_notification_email'
        and j.dedupe_key = n.id::text and j.organizer_id = n.organizer_id
      where n.payload->>'bookingRequestId' = $1
      order by n.created_at`,
    [bookingId],
  );

  return rows.map(({ type, payload: { bookingRequestId: _id, ...rest } }) => ({
    type,
    ...rest,
  }));
}

async function activeSchedule(manager: string) {
  const body = await json<{ eventDays: { id: string }[] }>(
    await call("/organizer-operations/schedule?month=2027-03-01", manager),
    200,
  );

  return body.eventDays.map(({ id }) => id);
}

/** Reads the service: its admin route only serves single-organizer databases. */
async function calendarCounts(organizerId: string, status?: Status) {
  const { listBookingRequestDailyCountsService } =
    await import("../src/services/booking-requests/list-booking-request-daily-counts.js");
  const { user_id: managerId } = await db
    .selectFrom("organizer_memberships")
    .select("user_id")
    .where("organizer_id", "=", organizerId)
    .executeTakeFirstOrThrow();

  return listBookingRequestDailyCountsService(db, managerId, "2027-03", status);
}

async function cancelBooking(bookingId: string, cookie: string) {
  return fetch(`${origin}/v1/booking-requests/${bookingId}/cancel`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "Plans changed" }),
    signal: AbortSignal.timeout(10_000),
  });
}

async function extraDay(
  bookingId: string,
  status: "requested" | "scheduled" | "postponed",
  date: string,
) {
  const { id } = await db
    .insertInto("event_days")
    .values({
      booking_request_id: bookingId,
      status,
      event_date: date,
      starts_at: `${date}T17:00:00Z`,
      ends_at: `${date}T18:00:00Z`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
}

async function persistedBooking(bookingId: string) {
  return {
    booking: await db
      .selectFrom("booking_requests")
      .selectAll()
      .where("id", "=", bookingId)
      .executeTakeFirstOrThrow(),
    days: await db
      .selectFrom("event_days")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .orderBy("id")
      .execute(),
    requests: await db
      .selectFrom("event_day_change_requests")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .orderBy("id")
      .execute(),
    history: await db
      .selectFrom("booking_request_status_history")
      .selectAll()
      .where("booking_request_id", "=", bookingId)
      .execute(),
    notices: await notified(bookingId),
  };
}

/** Queues two calls on the booking lock so that they commit in call order. */
async function queuedOnBooking(
  bookingId: string,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
) {
  const blocker = await pool.connect();

  async function waiting(count: number) {
    const deadline = Date.now() + 5_000;

    while (Date.now() < deadline) {
      const { rows } = await pool.query<{ waiting: number }>(
        `select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      );

      if (rows[0]!.waiting >= count) return;

      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.fail(`Expected ${count} calls to wait for the booking lock`);
  }

  try {
    await blocker.query("BEGIN");
    await blocker.query(
      "SELECT id FROM booking_requests WHERE id = $1 FOR UPDATE",
      [bookingId],
    );
    const earlier = first();
    await waiting(1);
    const later = second();
    await waiting(2);
    await blocker.query("COMMIT");

    return await Promise.all([earlier, later]);
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
  }
}

async function selections(bookingId: string) {
  const result = await sql`
    SELECT d.id, v.venue_id, v.added_by AS venue_added_by, v.notes AS venue_notes, p.package_id, p.added_by AS package_added_by,
           p.notes AS package_notes, p.addon_quantities, v.excess_minutes, s.service_id, s.added_by AS service_added_by, s.requested_hours::int, s.requested_pax, s.notes AS service_notes
    FROM event_days d
    JOIN event_days_venue v ON v.event_day_id = d.id
    JOIN event_days_package p ON p.event_day_id = d.id
    JOIN event_days_services s ON s.event_day_id = d.id
    WHERE d.booking_request_id = ${bookingId}
  `.execute(db);

  return result.rows as { id: string }[];
}

test("only the booking customer submits and only the scoped manager decides; cancellation is idempotent", async () => {
  const f = await fixture();
  const stranger = await account();
  const otherTenant = await organizer();
  const original = await persistedDay(f.day);
  const otherDay = await persistedDay(f.other);

  await json(await call(mine), 401);
  await json(await call(f.submit, stranger.cookie, cancel), 404);
  await json(
    await call(f.submit, f.customer, { ...cancel, proposedDate: "2027-03-20" }),
    400,
  );
  await json(
    await call(f.submit, f.customer, {
      kind: "reschedule",
      proposedDate: null,
    }),
    400,
  );
  await json(
    await call(f.submit, f.customer, {
      kind: "reschedule",
      proposedDate: "2027-02-30",
    }),
    400,
  );
  await json(
    await call(f.submit, f.customer, {
      kind: "reschedule",
      proposedDate: "2027-03-13",
    }),
    400,
  );

  const submitted = await Promise.all([
    call(f.submit, f.customer, cancel),
    call(f.submit, f.customer, cancel),
  ]);
  submitted.sort((a, b) => b.status - a.status);
  const pending = await request(submitted[0]!, 201);
  assert.equal(pending.status, "pending");
  assert.equal(pending.decidedAt, null);
  const stored = await db
    .selectFrom("event_day_change_requests")
    .select(["payload", "requested_by"])
    .where("id", "=", pending.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(stored.payload, {});
  assert.equal(stored.requested_by, f.customerId);

  for (const [path, cookie] of [
    [mine, f.customer],
    [f.queue, f.manager],
  ] as const) {
    const filtered = await json<{ requests: unknown[] }>(
      await call(`${path}?requestId=${pending.id}`, cookie),
      200,
    );
    assert.deepEqual(filtered.requests, [{ ...pending, payload: {} }]);
  }

  assert.deepEqual(await request(submitted[1]!, 200), pending);
  await json(
    await call(f.submit, f.customer, {
      kind: "reschedule",
      proposedDate: "2027-03-20",
    }),
    409,
  );
  assert.deepEqual(await persistedDay(f.day), original);
  assert.deepEqual(await activeSchedule(f.manager), [f.other, f.day]);
  assert.deepEqual(await list(await call(mine, f.customer)), [pending]);
  assert.deepEqual(
    await list(await call(f.queue, f.manager, undefined, true)),
    [pending],
  );
  assert.deepEqual(await list(await call(mine, stranger.cookie)), []);
  assert.deepEqual(
    await list(await call(otherTenant.queue, otherTenant.manager)),
    [],
  );
  await json(await call(f.queue, f.customer), 403);
  await json(await call(f.decision(pending.id), f.customer, approve), 403);
  await json(
    await call(
      `${otherTenant.queue}/${pending.id}/decision`,
      otherTenant.manager,
      approve,
    ),
    404,
  );

  const approved = await request(
    await call(f.decision(pending.id), f.manager, approve, true),
    200,
  );
  assert.equal(approved.status, "approved");
  assert.equal(approved.replacementDayId, null);
  assert.ok(approved.decidedAt);
  assert.deepEqual(
    await request(await call(f.decision(pending.id), f.manager, approve), 200),
    approved,
  );
  await json(await call(f.decision(pending.id), f.manager, decline), 409);
  await json(await call(f.submit, f.customer, cancel), 409);
  assert.equal((await persistedDay(f.day)).status, "cancelled");
  assert.deepEqual(await activeSchedule(f.manager), [f.other]);
  assert.deepEqual(await persistedDay(f.other), otherDay);
  assert.deepEqual(await list(await call(mine, f.customer, undefined, true)), [
    approved,
  ]);
  assert.deepEqual(await list(await call(f.queue, f.manager)), [approved]);
  assert.equal((await selections(f.booking)).length, 1);
  // Repeated submits and approvals add nothing. Approval sends only the day change.
  assert.deepEqual(await notified(f.booking), [
    {
      type: "day_change_requested",
      organizerId: f.id,
      kind: "cancel",
      date: "2027-03-13",
      proposedDate: null,
    },
    {
      type: "event_day_updated",
      eventDayId: f.day,
      change: "cancelled",
      date: "2027-03-13",
      previousDate: null,
    },
  ]);
});

test("approving the final cancellation closes the booking once", async () => {
  const f = await fixture();
  await db
    .updateTable("event_days")
    .set({ status: "cancelled" })
    .where("id", "=", f.other)
    .execute();
  await recordSubmissionAudit(pool, f.booking, "manual");
  const pending = await request(await call(f.submit, f.customer, cancel), 201);
  assert.deepEqual(await activeSchedule(f.manager), [f.day]);

  for (const status of [undefined, "accepted"] as const)
    assert.deepEqual(await calendarCounts(f.id, status), [
      { preferredDate: "2027-03-13", count: 1 },
    ]);

  const originalDay = await persistedDay(f.day);
  const beforeNotifications = await notified(f.booking);
  await pool.query(`
    ALTER TABLE event_day_change_requests ADD CONSTRAINT test_reject_final_approval CHECK (status <> 'approved') NOT VALID
  `);

  try {
    await json(await call(f.decision(pending.id), f.manager, approve), 500);
    assert.deepEqual(await persistedDay(f.day), originalDay);
    const booking = await db
      .selectFrom("booking_requests")
      .select("status")
      .where("id", "=", f.booking)
      .executeTakeFirstOrThrow();
    assert.equal(booking.status, "accepted");
    const history = await db
      .selectFrom("booking_request_status_history")
      .select("id")
      .where("booking_request_id", "=", f.booking)
      .where("status", "=", "cancelled")
      .execute();
    assert.equal(history.length, 0);
    assert.deepEqual(await notified(f.booking), beforeNotifications);
    assert.deepEqual(await list(await call(f.queue, f.manager)), [pending]);
  } finally {
    await pool.query(
      "ALTER TABLE event_day_change_requests DROP CONSTRAINT test_reject_final_approval",
    );
  }

  const [first, second] = await Promise.all([
    call(f.decision(pending.id), f.manager, approve).then((response) =>
      request(response, 200),
    ),
    call(f.decision(pending.id), f.manager, approve).then((response) =>
      request(response, 200),
    ),
  ]);

  assert.deepEqual(first, second);
  assert.equal((await persistedDay(f.day)).status, "cancelled");
  const booking = await db
    .selectFrom("booking_requests")
    .select("status")
    .where("id", "=", f.booking)
    .executeTakeFirstOrThrow();
  assert.equal(booking.status, "cancelled");
  const history = await db
    .selectFrom("booking_request_status_history")
    .select(["status", "reason"])
    .where("booking_request_id", "=", f.booking)
    .where("status", "=", "cancelled")
    .execute();
  assert.deepEqual(history, [
    { status: "cancelled", reason: "All event days were cancelled" },
  ]);
  assert.deepEqual(
    (await notified(f.booking)).map(({ type }) => type),
    ["day_change_requested", "booking_status_updated"],
  );
  assert.deepEqual(await activeSchedule(f.manager), []);

  for (const status of [undefined, "accepted", "cancelled"] as const)
    assert.deepEqual(await calendarCounts(f.id, status), []);
});

test("a remaining active day keeps the booking open", async () => {
  for (const status of ["requested", "scheduled", "postponed"] as const) {
    const f = await fixture(undefined, undefined, undefined, status);
    const pending = await request(
      await call(f.submit, f.customer, cancel),
      201,
    );
    await request(await call(f.decision(pending.id), f.manager, approve), 200);
    const booking = await db
      .selectFrom("booking_requests")
      .select("status")
      .where("id", "=", f.booking)
      .executeTakeFirstOrThrow();
    assert.notEqual(booking.status, "cancelled");
    assert.deepEqual(
      (await notified(f.booking)).map(({ type }) => type),
      ["day_change_requested", "event_day_updated"],
    );
  }
});

test("decline preserves the scheduled day and a new request can be submitted", async () => {
  const f = await fixture();
  const original = await persistedDay(f.day);
  const pending = await request(
    await call(f.submit, f.customer, cancel, true),
    201,
  );

  for (const declineReason of ["", "   ", "x".repeat(501)]) {
    await json(
      await call(f.decision(pending.id), f.manager, {
        decision: "decline",
        declineReason,
      }),
      400,
    );
  }

  await json(
    await call(f.decision(pending.id), f.manager, { decision: "decline" }),
    400,
  );
  await json(
    await call(f.decision(pending.id), f.manager, {
      decision: "approve",
      declineReason: "No",
    }),
    400,
  );
  const closed = await request(
    await call(f.decision(pending.id), f.manager, decline),
    200,
  );
  assert.equal(closed.status, "declined");
  assert.equal(closed.declineReason, "Unavailable");
  assert.deepEqual(
    await request(await call(f.decision(pending.id), f.manager, decline), 200),
    closed,
  );
  const notifications = await notified(f.booking);
  assert.deepEqual(
    notifications.map(({ type }) => type),
    ["day_change_requested", "day_change_declined"],
  );
  assert.deepEqual(notifications.at(-1), {
    type: "day_change_declined",
    kind: "cancel",
    date: "2027-03-13",
    proposedDate: null,
    reason: "Unavailable",
  });
  assert.deepEqual(await persistedDay(f.day), original);
  const next = await request(await call(f.submit, f.customer, cancel), 201);
  assert.notEqual(next.id, pending.id);
  assert.deepEqual(await list(await call(mine, f.customer)), [next, closed]);

  await db
    .updateTable("event_days")
    .set({ updated_at: sql<Date>`updated_at + interval '1 microsecond'` })
    .where("id", "=", f.day)
    .execute();
  await json(await call(f.decision(next.id), f.manager, approve), 409);
  assert.equal((await persistedDay(f.day)).status, "scheduled");
  const history = await list(await call(f.queue, f.manager));
  assert.equal(history.find((item) => item.id === next.id)?.status, "outdated");
  assert.deepEqual(
    history.find((item) => item.id === closed.id),
    closed,
  );
});

test("decline accepts the reason boundaries for an authorized organizer", async () => {
  for (const declineReason of ["x", "x".repeat(500)]) {
    const f = await fixture();
    const pending = await request(
      await call(f.submit, f.customer, cancel),
      201,
    );
    const decision = { decision: "decline", declineReason };

    await json(await call(f.decision(pending.id), f.customer, decision), 403);
    const closed = await request(
      await call(f.decision(pending.id), f.manager, decision),
      200,
    );
    assert.equal(closed.declineReason, declineReason);
  }
});

test("move rolls back fully, then concurrent approvals create one replacement with its own selections", async () => {
  const f = await fixture();
  const input = { kind: "reschedule", proposedDate: "2027-03-14" };
  const original = await persistedDay(f.day);
  const otherDay = await persistedDay(f.other);
  const beforeSelections = await selections(f.booking);
  const pending = await request(await call(f.submit, f.customer, input), 201);
  const stored = await db
    .selectFrom("event_day_change_requests")
    .select(["payload", "requested_by"])
    .where("id", "=", pending.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(stored.payload, { proposedDate: input.proposedDate });
  assert.equal(stored.requested_by, f.customerId);
  assert.deepEqual(await selections(f.booking), beforeSelections);
  assert.deepEqual(await persistedDay(f.day), original);
  await json(await call(f.decision(pending.id), f.manager, approve), 400);
  await json(
    await call(f.decision(pending.id), f.manager, {
      ...confirmMove,
      selections: { venueId: randomUUID() },
    }),
    400,
  );
  assert.deepEqual(await list(await call(f.queue, f.manager)), [pending]);
  assert.deepEqual(await persistedDay(f.day), original);
  await json(
    await call(f.decision(pending.id), f.manager, {
      ...approve,
      availabilityConfirmed: false,
    }),
    400,
  );

  // Reject the final decision write after the day and its links have been created.
  await pool.query(`
    ALTER TABLE event_day_change_requests ADD CONSTRAINT test_reject_approval CHECK (status <> 'approved') NOT VALID
  `);

  try {
    await json(await call(f.decision(pending.id), f.manager, confirmMove), 500);
    assert.deepEqual(await persistedDay(f.day), original);
    assert.deepEqual(await selections(f.booking), beforeSelections);
    assert.deepEqual(await list(await call(f.queue, f.manager)), [pending]);
    const days = await db
      .selectFrom("event_days")
      .select("id")
      .where("booking_request_id", "=", f.booking)
      .execute();
    assert.equal(days.length, 2);
  } finally {
    await pool.query(
      "ALTER TABLE event_day_change_requests DROP CONSTRAINT test_reject_approval",
    );
  }

  const [approved, retry] = await Promise.all([
    call(f.decision(pending.id), f.manager, confirmMove).then((response) =>
      request(response, 200),
    ),
    call(f.decision(pending.id), f.manager, confirmMove).then((response) =>
      request(response, 200),
    ),
  ]);

  assert.deepEqual(approved, retry);
  const history = await db
    .selectFrom("audit_events")
    .select("metadata")
    .where("inquiry_workflow_booking_id", "=", f.booking)
    .execute();
  assert.equal(history.length, 1);
  assert.equal(
    (history[0]!.metadata as { summary: string }).summary,
    "Event day moved",
  );
  assert.ok(approved.replacementDayId);
  assert.equal(approved.status, "approved");
  const moved = await persistedDay(f.day);
  const replacement = await persistedDay(approved.replacementDayId);
  assert.equal(moved.status, "moved");
  assert.equal(moved.replacement_event_day_id, replacement.id);
  assert.equal(replacement.booking_request_id, f.booking);
  assert.equal(replacement.status, "scheduled");
  assert.deepEqual(await activeSchedule(f.manager), [f.other, replacement.id]);
  assert.equal(
    replacement.starts_at?.toISOString(),
    "2027-03-15T03:30:00.000Z",
  );
  assert.equal(replacement.ends_at?.toISOString(), "2027-03-15T08:30:00.000Z");
  assert.equal(replacement.guest_count, original.guest_count);
  assert.deepEqual(await persistedDay(f.other), otherDay);
  const afterSelections = await selections(f.booking);
  assert.equal(afterSelections.length, 2);
  assert.deepEqual(
    afterSelections.find(({ id }) => id === f.day),
    beforeSelections[0],
  );
  assert.deepEqual(
    afterSelections.find(({ id }) => id === replacement.id),
    { ...beforeSelections[0], id: replacement.id },
  );
  assert.equal(
    (
      await db
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", f.booking)
        .execute()
    ).length,
    3,
  );
  assert.deepEqual(await list(await call(mine, f.customer)), [approved]);
  assert.deepEqual(await list(await call(f.queue, f.manager)), [approved]);
});

test("approved reschedules preserve both catalog arrangements and customer selections", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const f = await createIssue261Fixtures(db, pool);
  const booking = await f.booking("scheduled", "catalog");

  for (const [day, mode, date] of [
    [booking.first, "included", "2099-01-05"],
    [booking.second, "separate", "2099-01-06"],
  ] as const) {
    const before = (await selections(booking.id)).filter(
      (row) => row.id === day.id,
    );

    assert.equal(before.length, 2);
    const created = await submitDayChangeRequest(
      db,
      f.customer.id,
      booking.id,
      day.id,
      { kind: "reschedule", proposedDate: date },
    );
    assert.ok("request" in created);

    if (!("request" in created)) return;

    const decision = await decideDayChangeRequest(
      db,
      f.organizer.id,
      f.manager.id,
      created.request.id,
      confirmMove,
    );
    assert.ok("request" in decision);

    if (!("request" in decision)) return;

    const replacementId = decision.request.replacementDayId;
    assert.ok(replacementId);
    assert.notEqual(replacementId, day.id);
    const original = await persistedDay(day.id);
    const replacement = await persistedDay(replacementId);
    assert.equal(original.status, "moved");
    assert.equal(original.replacement_event_day_id, replacementId);
    assert.equal(replacement.booking_request_id, booking.id);
    assert.equal(original.venue_kind, mode);
    assert.equal(replacement.venue_kind, mode);
    const after = await selections(booking.id);
    assert.deepEqual(
      after.filter((row) => row.id === day.id),
      before,
    );
    assert.deepEqual(
      after.filter((row) => row.id === replacementId),
      before.map((row) => ({ ...row, id: replacementId })),
    );
    assert.equal(decision.request.status, "approved");
  }
});

test("DST gaps reject approval without consuming the original day or pending request", async () => {
  const f = await fixture(
    "2027-03-12T07:30:00Z",
    "2027-03-12T08:30:00Z",
    "2027-03-12",
  );
  const original = await persistedDay(f.day);
  const pending = await request(
    await call(f.submit, f.customer, {
      kind: "reschedule",
      proposedDate: "2027-03-14",
    }),
    201,
  );

  await json(await call(f.decision(pending.id), f.manager, confirmMove), 409);
  assert.deepEqual(await persistedDay(f.day), original);
  assert.deepEqual(await list(await call(mine, f.customer)), [pending]);
});

for (const sibling of ["requested", "postponed"] as const)
  test(`customer cancellation closes pending day changes beside a ${sibling} day`, async () => {
    const f = await fixture();
    const neighbor = await fixture(undefined, undefined, undefined, sibling);
    await extraDay(f.booking, sibling, "2027-03-18");
    const approvedDay = await extraDay(f.booking, "scheduled", "2027-03-16");

    const submitOn = (day: string) =>
      `/booking-requests/${f.booking}/days/${day}/change-requests`;

    const toApprove = await request(
      await call(submitOn(approvedDay), f.customer, cancel),
      201,
    );
    const approved = await request(
      await call(f.decision(toApprove.id), f.manager, approve),
      200,
    );
    const toDecline = await request(
      await call(f.submit, f.customer, cancel),
      201,
    );
    const declined = await request(
      await call(f.decision(toDecline.id), f.manager, decline),
      200,
    );
    const move = await request(
      await call(f.submit, f.customer, {
        kind: "reschedule",
        proposedDate: "2027-03-20",
      }),
      201,
    );
    const drop = await request(
      await call(submitOn(f.other), f.customer, cancel),
      201,
    );
    const elsewhere = await request(
      await call(neighbor.submit, neighbor.customer, cancel),
      201,
    );
    const before = await persistedBooking(f.booking);

    await json(await cancelBooking(f.booking, f.customer), 200);

    const history = [
      { ...drop, status: "closed" },
      { ...move, status: "closed" },
      declined,
      approved,
    ];
    assert.deepEqual(await list(await call(mine, f.customer)), history);
    assert.deepEqual(
      await list(await call(f.queue, f.manager, undefined, true)),
      history,
    );

    const after = await persistedBooking(f.booking);
    assert.equal(after.booking.status, "cancelled");
    assert.ok(after.days.every(({ status }) => status === "cancelled"));
    assert.equal(after.days.length, before.days.length);
    assert.deepEqual(after.requests, before.requests);
    assert.deepEqual(
      after.history.map(({ status }) => status),
      ["cancelled"],
    );
    assert.deepEqual(after.notices.slice(before.notices.length), [
      { type: "booking_cancelled_by_customer", organizerId: f.id },
    ]);

    for (const { id } of [move, drop])
      for (const body of [confirmMove, approve, decline])
        for (const useEdge of [false, true]) {
          const response = await call(f.decision(id), f.manager, body, useEdge);
          assert.match(
            JSON.stringify(await json(response, 409)),
            /booking was cancelled/,
          );
        }

    await json(await call(f.decision(move.id), f.customer, decline), 403);
    assert.deepEqual(
      await request(
        await call(f.decision(declined.id), f.manager, decline),
        200,
      ),
      declined,
    );
    assert.deepEqual(
      await request(
        await call(f.decision(approved.id), f.manager, approve),
        200,
      ),
      approved,
    );
    await json(await call(f.decision(declined.id), f.manager, approve), 409);
    await json(await call(f.decision(approved.id), f.manager, decline), 409);
    await json(await cancelBooking(f.booking, f.customer), 409);
    assert.deepEqual(await persistedBooking(f.booking), after);

    assert.deepEqual(await list(await call(mine, neighbor.customer)), [
      elsewhere,
    ]);
    const decided = await request(
      await call(neighbor.decision(elsewhere.id), neighbor.manager, approve),
      200,
    );
    assert.equal(decided.status, "approved");
  });

test("the booking lock orders a customer cancellation against a decision", async () => {
  for (const body of [approve, decline]) {
    const late = await fixture(undefined, undefined, undefined, "requested");
    const stale = await request(
      await call(late.submit, late.customer, cancel),
      201,
    );

    const [cancelled, rejected] = await queuedOnBooking(
      late.booking,
      () => cancelBooking(late.booking, late.customer),
      () => call(late.decision(stale.id), late.manager, body),
    );

    await json(cancelled, 200);
    await json(rejected, 409);
    assert.deepEqual(await list(await call(mine, late.customer)), [
      { ...stale, status: "closed" },
    ]);
    assert.deepEqual(
      (await notified(late.booking)).map(({ type }) => type),
      ["day_change_requested", "booking_cancelled_by_customer"],
    );

    const early = await fixture(undefined, undefined, undefined, "requested");
    const pending = await request(
      await call(early.submit, early.customer, cancel),
      201,
    );

    const [accepted, afterwards] = await queuedOnBooking(
      early.booking,
      () => call(early.decision(pending.id), early.manager, body),
      () => cancelBooking(early.booking, early.customer),
    );

    const decided = await request(accepted, 200);
    await json(afterwards, 200);
    assert.deepEqual(await list(await call(mine, early.customer)), [decided]);
    assert.deepEqual(
      (await notified(early.booking)).map(({ type }) => type),
      [
        "day_change_requested",
        body === approve ? "event_day_updated" : "day_change_declined",
        "booking_cancelled_by_customer",
      ],
    );
  }
});

test("a platform cancellation closes pending day changes too", async () => {
  const f = await fixture(undefined, undefined, undefined, "requested");
  const pending = await request(await call(f.submit, f.customer, cancel), 201);
  const { updateBookingStatusService } =
    await import("../src/services/booking-requests/update-booking-status.js");
  const platform = await account("admin");

  await updateBookingStatusService(db, f.booking, platform.id, "cancelled");

  assert.deepEqual(await list(await call(mine, f.customer)), [
    { ...pending, status: "closed" },
  ]);
  await json(await call(f.decision(pending.id), f.manager, decline), 409);
});

test("the request table has RLS and grants neither direct client role access", async () => {
  const result = await pool.query<{ relrowsecurity: boolean }>(
    "SELECT relrowsecurity FROM pg_class WHERE oid = 'public.event_day_change_requests'::regclass",
  );
  assert.equal(result.rows[0]?.relrowsecurity, true);

  for (const role of ["anon", "authenticated"]) {
    const grants = await pool.query<{ granted: boolean }>(
      `SELECT has_table_privilege($1, 'public.event_day_change_requests',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS granted`,
      [role],
    );
    assert.equal(grants.rows[0]?.granted, false, role);
  }
});

test("Node and the Edge dispatcher document all four routes", async () => {
  const paths = [
    ["/v1/booking-requests/mine/change-requests", "get"],
    ["/v1/booking-requests/{bookingId}/days/{dayId}/change-requests", "post"],
    ["/v1/organizers/{slug}/change-requests", "get"],
    ["/v1/organizers/{slug}/change-requests/{requestId}/decision", "post"],
  ];

  for (const response of [
    await fetch(`${origin}/openapi.json`),
    await edge.request("/openapi.json"),
  ]) {
    const doc = await json<{ paths: Record<string, Record<string, unknown>> }>(
      response,
      200,
    );

    for (const [path, method] of paths) assert.ok(doc.paths[path!]?.[method!]);

    assert.match(JSON.stringify(doc.paths[paths[0]![0]!]), /"closed"/);
  }
});

test("service proposal builds one mixed change without changing the day", async () => {
  const f = await fixture();
  const extra = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Additional service",
    description: "Service",
  });
  const third = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Removable service",
    description: "Service",
  });
  await insertDayServiceFixture(db, {
    event_day_id: f.day,
    service_id: third.id,
    added_by: "customer",
  });
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");
  const { normalizeProposal, proposalPlan } =
    await import("../src/services/booking-requests/day-change-proposals.js");

  const day = (await listBookingEventDaysData(db, [f.booking]))
    .get(f.booking)!
    .find((item) => item.id === f.day)!;

  const old = day.services.find((item) => item.serviceId !== third.id)!;

  const removed = day.services.find((item) => item.serviceId === third.id)!;

  const proposal = normalizeProposal({
    kind: "service_change",
    payload: {
      changes: [
        { op: "add", catalogServiceId: extra.id, values: { requestedPax: 3 } },
        {
          op: "update",
          serviceLineId: old.serviceLineId!,
          values: { requestedHours: 4 },
        },
        { op: "remove", serviceLineId: removed.serviceLineId! },
      ],
    },
  });

  const result = await db
    .transaction()
    .execute((trx) => proposalPlan(trx, f.id, day, proposal));

  assert.ok(!("error" in result));

  if ("error" in result) return;

  assert.deepEqual(
    result.plan.services?.map((item) => item.serviceId).sort(),
    [old.serviceId, extra.id].sort(),
  );
  assert.equal(
    result.plan.services?.find((item) => item.serviceId === old.serviceId)
      ?.requestedHours,
    4,
  );
  assert.equal(
    (await listBookingEventDaysData(db, [f.booking]))
      .get(f.booking)!
      .find((item) => item.id === f.day)!.services.length,
    2,
  );
  const invalid = normalizeProposal({
    kind: "service_change",
    payload: { changes: [{ op: "remove", serviceLineId: randomUUID() }] },
  });

  const rejected = await db
    .transaction()
    .execute((trx) => proposalPlan(trx, f.id, day, invalid));

  assert.ok("error" in rejected);
});

test("scheduled venue routes enforce privacy, retries, and stale decisions", async () => {
  const f = await fixture();
  const stranger = await account();
  const proposal = {
    kind: "venue_change",
    payload: {
      venueKind: "customer_provided",
      customerVenue: {
        name: "Hotel",
        address: "Private Road",
        instructions: null,
      },
    },
  };
  await json(
    await call(f.submit, f.customer, { ...proposal, proposedDate: null }),
    400,
  );
  await json(
    await call(f.submit, f.customer, {
      ...proposal,
      payload: { ...proposal.payload, display: {} },
    }),
    400,
  );
  const created = await request(
    await call(f.submit, f.customer, proposal),
    201,
  );
  assert.equal(
    (await request(await call(f.submit, f.customer, proposal), 200)).id,
    created.id,
  );
  await json(
    await call(f.submit, f.customer, { kind: "cancel", proposedDate: null }),
    409,
  );
  const query = `?requestId=${encodeURIComponent(created.id)}`;
  assert.equal(
    JSON.stringify(await list(await call(mine, f.customer))).includes(
      "Private Road",
    ),
    false,
  );
  const detail = await json<{ requests: Array<{ payload: unknown }> }>(
    await call(`${mine}${query}`, f.customer),
    200,
  );
  assert.ok(JSON.stringify(detail).includes("Private Road"));
  assert.deepEqual(
    await list(await call(`${mine}${query}`, stranger.cookie)),
    [],
  );
  await db
    .updateTable("event_days")
    .set({ updated_at: sql<Date>`updated_at + interval '1 second'` })
    .where("id", "=", f.day)
    .execute();
  await json(await call(f.decision(created.id), f.manager, approve), 409);
  await json(
    await call(f.decision(created.id), f.manager, {
      decision: "decline",
      declineReason: "Unavailable",
    }),
    409,
  );
  assert.equal(
    (await list(await call(`${mine}${query}`, f.customer)))[0]!.status,
    "outdated",
  );
});

test("new change routes deny other customers and unauthorized organizers", async () => {
  for (const kind of ["venue_change", "service_change"] as const) {
    const f = await fixture();
    const stranger = await account();
    const other = await organizer();
    const readOnly = await account();
    await db
      .insertInto("organizer_memberships")
      .values({ organizer_id: f.id, user_id: readOnly.id, role: "customer" })
      .execute();
    const line = await db
      .selectFrom("event_days_services")
      .select("id")
      .where("event_day_id", "=", f.day)
      .executeTakeFirstOrThrow();
    const proposal =
      kind === "venue_change"
        ? {
            kind,
            payload: {
              venueKind: "customer_provided",
              customerVenue: {
                name: "Hotel",
                address: "Private Road",
                instructions: null,
              },
            },
          }
        : {
            kind,
            payload: {
              changes: [
                {
                  op: "update",
                  serviceLineId: line.id,
                  values: { requestedHours: 4 },
                },
              ],
            },
          };
    const before = await persistedDay(f.day);
    await json(await call(f.submit, stranger.cookie, proposal), 404);
    assert.deepEqual(await persistedDay(f.day), before);
    assert.deepEqual(await notified(f.booking), []);
    const created = await request(
      await call(f.submit, f.customer, proposal),
      201,
    );
    const saved = await db
      .selectFrom("event_day_change_requests")
      .selectAll()
      .where("id", "=", created.id)
      .executeTakeFirstOrThrow();
    const notices = await notified(f.booking);
    const query = `?requestId=${created.id}`;
    assert.deepEqual(
      await list(await call(`${mine}${query}`, stranger.cookie)),
      [],
    );
    assert.deepEqual(
      await list(await call(`${other.queue}${query}`, other.manager)),
      [],
    );
    await json(
      await call(
        `${other.queue}/${created.id}/decision`,
        other.manager,
        approve,
      ),
      404,
    );
    await json(
      await call(f.decision(created.id), readOnly.cookie, approve),
      403,
    );
    assert.deepEqual(await persistedDay(f.day), before);
    assert.deepEqual(
      await db
        .selectFrom("event_day_change_requests")
        .selectAll()
        .where("id", "=", created.id)
        .executeTakeFirstOrThrow(),
      saved,
    );
    assert.deepEqual(await notified(f.booking), notices);
    assert.equal(JSON.stringify(notices).includes("Private Road"), false);
  }
});

test("competing scheduled route submissions create only one request", async () => {
  const f = await fixture();
  const proposal = {
    kind: "venue_change",
    payload: {
      venueKind: "customer_provided",
      customerVenue: { name: "Hotel", address: "Road", instructions: null },
    },
  };
  const responses = await Promise.all([
    call(f.submit, f.customer, proposal),
    call(f.submit, f.customer, { kind: "cancel", proposedDate: null }),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [201, 409],
  );
});

test("scheduled venue route approves a private proposal", async () => {
  const f = await fixture();
  const proposal = {
    kind: "venue_change",
    payload: {
      venueKind: "customer_provided",
      customerVenue: {
        name: "Hotel",
        address: "Private Road",
        instructions: null,
      },
    },
  };
  const created = await request(
    await call(f.submit, f.customer, proposal),
    201,
  );
  const detail = await json<{ requests: unknown[] }>(
    await call(`${f.queue}?requestId=${created.id}`, f.manager),
    200,
  );
  assert.equal(detail.requests.length, 1);
  assert.equal(
    (await request(await call(f.decision(created.id), f.manager, approve), 200))
      .status,
    "approved",
  );
  assert.equal(
    (await persistedDay(f.day)).customer_venue_address,
    "Private Road",
  );
});

test("venue request retry, privacy, approval, and competing decisions", async () => {
  const f = await fixture();
  const {
    submitDayChangeRequest,
    decideDayChangeRequest,
    listDayChangeRequests,
  } = await import("../src/services/booking-requests/day-change-requests.js");
  const manager = await db
    .selectFrom("organizer_memberships")
    .select("user_id")
    .where("organizer_id", "=", f.id)
    .executeTakeFirstOrThrow();
  const proposal = {
    kind: "venue_change" as const,
    payload: {
      venueKind: "customer_provided" as const,
      customerVenue: {
        name: " Hotel ",
        address: " Private Road ",
        instructions: null,
      },
    },
  };
  const created = await submitDayChangeRequest(
    db,
    f.customerId,
    f.booking,
    f.day,
    proposal,
  );
  assert.ok("request" in created);

  if (!("request" in created)) return;

  const retry = await submitDayChangeRequest(
    db,
    f.customerId,
    f.booking,
    f.day,
    proposal,
  );
  assert.ok("request" in retry);

  if (!("request" in retry)) return;

  assert.equal(retry.request.id, created.request.id);
  assert.equal(retry.status, 200);
  const conflict = await submitDayChangeRequest(
    db,
    f.customerId,
    f.booking,
    f.day,
    { kind: "cancel", proposedDate: null },
  );
  assert.ok("error" in conflict && conflict.status === 409);
  const summaries = await listDayChangeRequests(db, {
    customerId: f.customerId,
  });
  assert.ok(!JSON.stringify(summaries).includes("Private Road"));
  const stranger = await account();
  assert.deepEqual(
    await listDayChangeRequests(
      db,
      { customerId: stranger.id },
      created.request.id,
    ),
    [],
  );
  const before = await persistedDay(f.day);
  const outcomes = await Promise.all([
    decideDayChangeRequest(
      db,
      f.id,
      manager.user_id,
      created.request.id,
      approve,
    ),
    decideDayChangeRequest(db, f.id, manager.user_id, created.request.id, {
      decision: "decline",
      declineReason: "Unavailable",
    }),
  ]);
  assert.equal(outcomes.filter((item) => "request" in item).length, 1);

  const winner = outcomes.find((item) => "request" in item)!;

  if (!("request" in winner)) return;

  const after = await persistedDay(f.day);

  if (winner.request.status === "approved") {
    assert.equal(after.id, before.id);
    assert.equal(after.status, "scheduled");
    assert.equal(after.customer_venue_address, "Private Road");
  } else {
    assert.equal(after.customer_venue_address, before.customer_venue_address);
  }

  assert.ok(
    !JSON.stringify(await notified(f.booking)).includes("Private Road"),
  );
});

test("stale venue requests cannot be approved or declined", async () => {
  const f = await fixture();
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const manager = await db
    .selectFrom("organizer_memberships")
    .select("user_id")
    .where("organizer_id", "=", f.id)
    .executeTakeFirstOrThrow();
  const created = await submitDayChangeRequest(
    db,
    f.customerId,
    f.booking,
    f.day,
    {
      kind: "venue_change",
      payload: {
        venueKind: "customer_provided",
        customerVenue: { name: "Hotel", address: "Road", instructions: null },
      },
    },
  );
  assert.ok("request" in created);

  if (!("request" in created)) return;

  await db
    .updateTable("event_days")
    .set({ updated_at: sql<Date>`updated_at + interval '1 second'` })
    .where("id", "=", f.day)
    .execute();
  const before = await persistedDay(f.day);
  const stale = await decideDayChangeRequest(
    db,
    f.id,
    manager.user_id,
    created.request.id,
    approve,
  );
  assert.ok("error" in stale && stale.status === 409);
  const declined = await decideDayChangeRequest(
    db,
    f.id,
    manager.user_id,
    created.request.id,
    { decision: "decline", declineReason: "Unavailable" },
  );
  assert.ok("error" in declined && declined.status === 409);
  assert.deepEqual(await persistedDay(f.day), before);
});

test("cancelled bookings keep legacy pending history closed when the day changes", async () => {
  const f = await fixture();
  const created = await request(await call(f.submit, f.customer, cancel), 201);
  await db
    .updateTable("booking_requests")
    .set({ status: "cancelled" })
    .where("id", "=", f.booking)
    .execute();
  await db
    .updateTable("event_days")
    .set({ guest_count: 30 })
    .where("id", "=", f.day)
    .execute();
  const history = await list(
    await call(`${mine}?requestId=${created.id}`, f.customer),
  );
  assert.equal(history[0]!.status, "closed");
  await json(await call(f.decision(created.id), f.manager, approve), 409);
});

test("all legacy pending kinds become outdated when day selections change", async () => {
  for (const kind of [
    "cancel",
    "reschedule",
    "venue_change",
    "service_change",
  ] as const) {
    const f = await fixture();
    const original = await readDay(f.booking, f.day);
    const proposal =
      kind === "cancel"
        ? { kind, proposedDate: null }
        : kind === "reschedule"
          ? { kind, proposedDate: "2027-03-16" }
          : kind === "venue_change"
            ? {
                kind,
                payload: {
                  venueKind: "customer_provided",
                  customerVenue: {
                    name: "Hotel",
                    address: "Road",
                    instructions: null,
                  },
                },
              }
            : {
                kind,
                payload: {
                  changes: [
                    {
                      op: "update",
                      serviceLineId: original.services[0]!.serviceLineId,
                      values: { requestedHours: 4 },
                    },
                  ],
                },
              };
    const created = await request(
      await call(f.submit, f.customer, proposal),
      201,
    );
    const notices = await notified(f.booking);
    await db
      .updateTable("event_days_services")
      .set({ requested_pax: 13 })
      .where("event_day_id", "=", f.day)
      .execute();
    const history = await list(
      await call(`${mine}?requestId=${created.id}`, f.customer),
    );
    assert.equal(history[0]!.status, "outdated", kind);
    await json(await call(f.decision(created.id), f.manager, approve), 409);
    await json(await call(f.decision(created.id), f.manager, decline), 409);
    assert.deepEqual(await notified(f.booking), notices);
    const replacement = await request(
      await call(f.submit, f.customer, cancel),
      201,
    );
    assert.notEqual(replacement.id, created.id);
    assert.equal(
      (
        await list(await call(`${mine}?requestId=${created.id}`, f.customer))
      )[0]!.status,
      "outdated",
    );
  }
});

test("mixed service approval applies once, and a failed decision rolls back", async () => {
  const f = await fixture();
  await db
    .updateTable("event_days")
    .set({ venue_kind: "separate" })
    .where("id", "=", f.day)
    .execute();
  const { decideDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");
  const manager = await db
    .selectFrom("organizer_memberships")
    .select("user_id")
    .where("organizer_id", "=", f.id)
    .executeTakeFirstOrThrow();
  const add = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Added",
    description: "Added service",
  });
  const remove = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Removed",
    description: "Removed service",
  });
  await insertDayServiceFixture(db, {
    event_day_id: f.day,
    service_id: remove.id,
    added_by: "customer",
  });

  const original = (await listBookingEventDaysData(db, [f.booking]))
    .get(f.booking)!
    .find((day) => day.id === f.day)!;

  const first = original.services.find((item) => item.serviceId !== remove.id)!;

  const second = original.services.find(
    (item) => item.serviceId === remove.id,
  )!;

  const proposal = {
    kind: "service_change",
    payload: {
      changes: [
        { op: "add", catalogServiceId: add.id, values: {} },
        {
          op: "update",
          serviceLineId: first.serviceLineId!,
          values: { requestedHours: 4 },
        },
        { op: "remove", serviceLineId: second.serviceLineId! },
      ],
    },
  };
  const invalid = {
    kind: "service_change",
    payload: {
      changes: [
        ...proposal.payload.changes,
        { op: "remove", serviceLineId: randomUUID() },
      ],
    },
  };
  await json(await call(f.submit, f.customer, invalid), 409);
  const createdRequest = await request(
    await call(f.submit, f.customer, proposal),
    201,
  );
  const created = { request: createdRequest };
  assert.equal(
    (await request(await call(f.submit, f.customer, proposal), 200)).id,
    createdRequest.id,
  );
  const detail = await json<{ requests: unknown[] }>(
    await call(`${f.queue}?requestId=${createdRequest.id}`, f.manager),
    200,
  );
  assert.equal(detail.requests.length, 1);

  const before = await persistedBooking(f.booking);
  await pool.query(
    "ALTER TABLE event_day_change_requests ADD CONSTRAINT test_reject_service_approval CHECK (status <> 'approved') NOT VALID",
  );

  try {
    await assert.rejects(
      decideDayChangeRequest(
        db,
        f.id,
        manager.user_id,
        created.request.id,
        approve,
      ),
    );
  } finally {
    await pool.query(
      "ALTER TABLE event_day_change_requests DROP CONSTRAINT test_reject_service_approval",
    );
  }

  assert.deepEqual(await persistedBooking(f.booking), before);
  const decided = await request(
    await call(f.decision(createdRequest.id), f.manager, approve),
    200,
  );
  assert.equal(decided.status, "approved");
  const repeated = await request(
    await call(f.decision(createdRequest.id), f.manager, approve),
    200,
  );
  assert.equal(repeated.status, "approved");

  const current = (await listBookingEventDaysData(db, [f.booking]))
    .get(f.booking)!
    .find((day) => day.id === f.day)!;

  assert.deepEqual(
    current.services.map((item) => item.serviceId).sort(),
    [first.serviceId, add.id].sort(),
  );
  assert.equal(
    current.services.find((item) => item.serviceId === first.serviceId)
      ?.requestedHours,
    4,
  );
  assert.equal(current.status, "scheduled");
  const addedRow = await db
    .selectFrom("event_days_services")
    .select("added_by")
    .where("event_day_id", "=", f.day)
    .where("service_id", "=", add.id)
    .executeTakeFirstOrThrow();
  assert.equal(addedRow.added_by, "customer");
  const notices = await notified(f.booking);
  assert.equal(
    notices.filter((notice) => notice.type === "event_day_updated").length,
    1,
  );
  const { listDayChangeRequests } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const { dayChangeDetailSchema } =
    await import("@event-management/contracts/booking-requests");
  const history = dayChangeDetailSchema.parse(
    (
      await listDayChangeRequests(
        db,
        { customerId: f.customerId },
        created.request.id,
      )
    )[0],
  );
  assert.equal(history.kind, "service_change");

  if (history.kind === "service_change")
    assert.equal(history.payload.display.changes[2]?.name, "Removed");
});

test("confirmed same-date time edit previews safely and creates a replacement", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const f = await createIssue261Fixtures(db, pool);
  const booking = await f.booking("scheduled", "catalog");
  const quote = await f.acceptedQuote(booking);
  const section = await db
    .selectFrom("event_days_quotations")
    .select("id")
    .where("booking_quotation_id", "=", quote.id)
    .where("event_day_id", "=", booking.first.id)
    .executeTakeFirstOrThrow();
  await db
    .insertInto("inquiry_event_briefs")
    .values({
      booking_request_id: booking.id,
      event_day_id: booking.first.id,
      organizer_id: f.organizer.id,
      quotation_id: section.id,
      confirmed_by: f.manager.id,
    })
    .execute();
  const before = await readDay(booking.id, booking.first.id);
  const input = await editInput(booking.id, booking.first.id);
  input.payload.day.startsAt = new Date(
    Date.parse(before.startsAt!) + 3600000,
  ).toISOString();
  input.payload.day.endsAt = new Date(
    Date.parse(before.endsAt!) + 3600000,
  ).toISOString();
  const submit = `/booking-requests/${booking.id}/days/${booking.first.id}/change-requests`;
  const created = await request(
    await call(submit, f.customer.cookie, input),
    201,
  );
  assert.equal((await persistedDay(booking.first.id)).status, "scheduled");
  const decision = `/organizers/${f.organizer.slug}/change-requests/${created.id}/decision`;
  await json(await call(decision, f.manager.cookie, approve), 400);
  const approved = await request(
    await call(decision, f.manager.cookie, confirmMove),
    200,
  );
  assert.ok(approved.replacementDayId);
  assert.notEqual(approved.replacementDayId, booking.first.id);
  const replacement = await readDay(booking.id, approved.replacementDayId!);
  assert.equal(replacement.date, before.date);
  assert.equal(replacement.startsAt, input.payload.day.startsAt);
  assert.equal(replacement.endsAt, input.payload.day.endsAt);
  assert.equal(replacement.packageId, before.packageId);
  assert.equal(replacement.venueId, before.venueId);
  assert.deepEqual(
    replacement.services.map((item) => item.serviceId).sort(),
    before.services.map((item) => item.serviceId).sort(),
  );
  assert.equal((await persistedDay(booking.first.id)).status, "moved");
  assert.ok(
    await db
      .selectFrom("inquiry_event_briefs")
      .select("id")
      .where("event_day_id", "=", booking.first.id)
      .executeTakeFirst(),
  );
  const notices = await notified(booking.id);
  assert.ok(
    notices.some(
      (item) =>
        item.type === "event_day_updated" &&
        "change" in item &&
        item.change === "edit_day",
    ),
  );
});

test("same-price private venue approval outdates the accepted quote without erasing its response", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const f = await createIssue261Fixtures(db, pool);
  const booking = await f.booking("scheduled", "private-help");
  const quote = await f.acceptedQuote(booking);
  const created = await submitDayChangeRequest(
    db,
    f.customer.id,
    booking.id,
    booking.first.id,
    {
      kind: "venue_change",
      payload: {
        venueKind: "customer_provided",
        customerVenue: {
          name: "Other hotel",
          address: "Other Road",
          instructions: null,
        },
      },
    },
  );
  assert.ok("request" in created);

  if (!("request" in created)) return;

  const result = await decideDayChangeRequest(
    db,
    f.organizer.id,
    f.manager.id,
    created.request.id,
    approve,
  );
  assert.ok("request" in result && result.request.status === "approved");
  const after = await db
    .selectFrom("booking_quotations")
    .select(["status", "customer_response", "responded_by"])
    .where("id", "=", quote.id)
    .executeTakeFirstOrThrow();
  assert.equal(after.status, "outdated");
  assert.equal(after.customer_response, "accepted");
  assert.equal(after.responded_by, f.customer.id);
  const current = await persistedDay(booking.first.id);
  assert.equal(current.customer_venue_address, "Other Road");
  assert.equal(current.status, "scheduled");
});

test("proposal retries preserve add-on case and ignore add-on ordering", async () => {
  const { normalizeProposal } =
    await import("../src/services/booking-requests/day-change-proposals.js");
  const serviceLineId = randomUUID();

  const input = (addonQuantities: { addonId: string; quantity: number }[]) =>
    normalizeProposal({
      kind: "service_change",
      payload: {
        changes: [{ op: "update", serviceLineId, values: { addonQuantities } }],
      },
    });

  const vip = { addonId: "VIP", quantity: 1 };
  const other = { addonId: "audio", quantity: 2 };
  assert.deepEqual(input([vip, other]), input([other, vip]));
  assert.notDeepEqual(input([vip]), input([{ ...vip, addonId: "vip" }]));
});

test("package service removals distinguish mandatory from paid", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");
  const { proposalPlan, normalizeProposal } =
    await import("../src/services/booking-requests/day-change-proposals.js");
  const f = await createIssue261Fixtures(db, pool);
  await insertPackageServiceFixture(db, {
    organizer_id: f.organizer.id,
    package_id: f.package.id,
    service_id: f.services.catering.id,
    add_price_minor: 0,
    sort_order: 0,
  });
  await insertPackageServiceFixture(db, {
    organizer_id: f.organizer.id,
    package_id: f.package.id,
    service_id: f.services.sound.id,
    add_price_minor: 500,
    sort_order: 1,
  });
  const booking = await f.booking("scheduled", "catalog");

  const day = (await listBookingEventDaysData(db, [booking.id]))
    .get(booking.id)!
    .find((item) => item.id === booking.first.id)!;

  const mandatory = day.services.find(
    (item) => item.serviceId === f.services.catering.id,
  )!;

  const paid = day.services.find(
    (item) => item.serviceId === f.services.sound.id,
  )!;

  const plan = (id: string) =>
    db.transaction().execute((trx) =>
      proposalPlan(
        trx,
        f.organizer.id,
        day,
        normalizeProposal({
          kind: "service_change",
          payload: { changes: [{ op: "remove", serviceLineId: id }] },
        }),
      ),
    );

  assert.ok("error" in (await plan(mandatory.serviceLineId!)));
  assert.ok(!("error" in (await plan(paid.serviceLineId!))));
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const created = await submitDayChangeRequest(
    db,
    f.customer.id,
    booking.id,
    day.id,
    {
      kind: "service_change",
      payload: {
        changes: [{ op: "remove", serviceLineId: paid.serviceLineId! }],
      },
    },
  );
  assert.ok("request" in created);

  if (!("request" in created)) return;

  const approved = await decideDayChangeRequest(
    db,
    f.organizer.id,
    f.manager.id,
    created.request.id,
    { decision: "approve" },
  );
  assert.ok("request" in approved);
  const rows = await db
    .selectFrom("event_days_services")
    .select("service_id")
    .where("event_day_id", "=", day.id)
    .execute();
  assert.ok(rows.some((row) => row.service_id === mandatory.serviceId));
  assert.ok(!rows.some((row) => row.service_id === paid.serviceId));
});

test("reordering stored add-ons is an effective no-op", async () => {
  const f = await fixture();
  const { submitDayChangeRequest } =
    await import("../src/services/booking-requests/day-change-requests.js");
  const service = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Options",
    description: "Options",
    addons: JSON.stringify([
      { id: "VIP", label: "VIP", unit: "item", priceMinor: 20 },
      { id: "audio", label: "Audio", unit: "item", priceMinor: 30 },
    ]),
  });
  await insertDayServiceFixture(db, {
    event_day_id: f.day,
    service_id: service.id,
    added_by: "customer",
    addon_quantities: JSON.stringify([
      { addonId: "audio", quantity: 2 },
      { addonId: "VIP", quantity: 1 },
    ]),
  });
  const line = await db
    .selectFrom("event_days_services")
    .select("id")
    .where("event_day_id", "=", f.day)
    .where("service_id", "=", service.id)
    .executeTakeFirstOrThrow();
  const before = await persistedDay(f.day);
  const result = await submitDayChangeRequest(
    db,
    f.customerId,
    f.booking,
    f.day,
    {
      kind: "service_change",
      payload: {
        changes: [
          {
            op: "update",
            serviceLineId: line.id,
            values: {
              addonQuantities: [
                { addonId: "VIP", quantity: 1 },
                { addonId: "audio", quantity: 2 },
              ],
            },
          },
        ],
      },
    },
  );
  assert.ok("error" in result && result.status === 409);
  assert.deepEqual(await persistedDay(f.day), before);
  const stored = await db
    .selectFrom("event_days_services")
    .select("addon_quantities")
    .where("id", "=", line.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(stored.addon_quantities, [
    { addonId: "audio", quantity: 2 },
    { addonId: "VIP", quantity: 1 },
  ]);
});

test("package service proposal snapshots pinned names and add-on labels", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");
  const { proposalPlan, normalizeProposal } =
    await import("../src/services/booking-requests/day-change-proposals.js");
  const f = await createIssue261Fixtures(db, pool);
  await reviseServiceFixture(db, f.services.lighting.id, {
    name: "Pinned lighting",
    addons: JSON.stringify([
      { id: "VIP", label: "Pinned VIP", unit: "item", priceMinor: 25 },
    ]),
  });
  await insertPackageServiceFixture(db, {
    organizer_id: f.organizer.id,
    package_id: f.package.id,
    service_id: f.services.lighting.id,
    add_price_minor: 500,
    sort_order: 0,
  });
  await reviseServiceFixture(db, f.services.lighting.id, {
    name: "New lighting",
    addons: JSON.stringify([
      { id: "VIP", label: "New VIP", unit: "item", priceMinor: 30 },
    ]),
  });
  const booking = await f.booking("scheduled", "catalog");

  const day = (await listBookingEventDaysData(db, [booking.id]))
    .get(booking.id)!
    .find((item) => item.id === booking.first.id)!;

  const proposal = normalizeProposal({
    kind: "service_change",
    payload: {
      changes: [
        {
          op: "add",
          catalogServiceId: f.services.lighting.id,
          values: { addonQuantities: [{ addonId: "VIP", quantity: 1 }] },
        },
      ],
    },
  });

  const result = await db
    .transaction()
    .execute((trx) => proposalPlan(trx, f.organizer.id, day, proposal));

  assert.ok(!("error" in result));

  if ("error" in result) return;

  assert.deepEqual(result.display, {
    changes: [
      {
        name: "Pinned lighting",
        before: null,
        after: {
          requestedPax: null,
          requestedHours: null,
          addonQuantities: [
            { addonId: "VIP", quantity: 1, name: "Pinned VIP" },
          ],
        },
      },
    ],
  });
});

test("catalog venue proposal retains its original label after rename", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const f = await createIssue261Fixtures(db, pool);
  const booking = await f.booking("scheduled", "private-help");
  const submit = `/booking-requests/${booking.id}/days/${booking.first.id}/change-requests`;
  const created = await request(
    await call(submit, f.customer.cookie, {
      kind: "venue_change",
      payload: { venueKind: "catalog", venueId: f.separateVenue.id },
    }),
    201,
  );
  await reviseVenueFixture(db, f.separateVenue.id, { name: "Renamed hall" });
  const detail = await json<{
    requests: Array<{
      payload: { display: { after: { name: string; venueId: string } } };
    }>;
  }>(await call(`${mine}?requestId=${created.id}`, f.customer.cookie), 200);
  assert.equal(detail.requests.length, 1);
  assert.equal(detail.requests[0]!.payload.display.after.name, "Separate hall");
  assert.equal(
    detail.requests[0]!.payload.display.after.venueId,
    f.separateVenue.id,
  );
});

async function editInput(bookingId: string, dayId: string) {
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");

  const day = (await listBookingEventDaysData(db, [bookingId]))
    .get(bookingId)!
    .find((item) => item.id === dayId)!;

  return {
    kind: "edit_day" as const,
    expectedUpdatedAt: day.updatedAt,
    payload: {
      day: {
        date: day.date,
        startsAt: day.startsAt,
        endsAt: day.endsAt,
        guestCount: day.guestCount,
        setup: day.setup,
        notes: null,
        venueId: day.venueId,
        venueKind: day.venueId
          ? day.venueIsSeparate
            ? ("separate" as const)
            : ("included" as const)
          : ("none" as const),
        ...(day.venueId && day.venueIncludedMinutes !== null
          ? {
              venueMinutes: day.venueIncludedMinutes + day.venueExcessMinutes,
            }
          : {}),
        packageId: day.packageId,
        packageAddons: day.packageAddons.map(({ id, quantity }) => ({
          addonId: id,
          quantity,
        })),
        services: day.services.map((service) => ({
          serviceId: service.serviceId,
          ...(service.requestedHours !== null
            ? { requestedHours: service.requestedHours }
            : {}),
          ...(service.requestedPax != null
            ? { requestedPax: service.requestedPax }
            : {}),

          addonQuantities: service.addonQuantities ?? [],
        })),
      },
    },
  };
}

async function readDay(bookingId: string, dayId: string) {
  const { listBookingEventDaysData } =
    await import("../src/data/booking-requests/list-booking-event-days.js");

  return (await listBookingEventDaysData(db, [bookingId]))
    .get(bookingId)!
    .find((day) => day.id === dayId)!;
}

test("whole-day edit previews mixed changes privately, retries, and approves in place", async () => {
  const f = await fixture();
  const stranger = await account();
  await db
    .updateTable("event_days")
    .set({ notes: "Private day note" })
    .where("id", "=", f.day)
    .execute();
  const input = await editInput(f.booking, f.day);
  await json(
    await call(f.submit, f.customer, {
      ...input,
      payload: { day: { ...input.payload.day, notes: "Injected" } },
    }),
    400,
  );
  await json(
    await call(f.submit, f.customer, {
      ...input,
      payload: { day: { ...input.payload.day, setup: "Injected" } },
    }),
    400,
  );
  input.payload.day.guestCount = 30;

  input.payload.day.services[0]!.requestedHours = 4;
  const before = await persistedDay(f.day);
  const created = await request(await call(f.submit, f.customer, input), 201);
  assert.equal(
    (await request(await call(f.submit, f.customer, input), 200)).id,
    created.id,
  );
  assert.deepEqual(await persistedDay(f.day), before);
  await json(await call(f.submit, stranger.cookie, input), 404);
  const details = await json<{
    requests: Array<{
      payload: {
        before: { guestCount: number | null };
        after: {
          guestCount: number | null;
          notes: string | null;
          package: { addons: Array<{ name: string; quantity: number }> } | null;
        };
        plan?: unknown;
      };
    }>;
  }>(await call(`${mine}?requestId=${created.id}`, f.customer), 200);
  assert.equal(details.requests[0]!.payload.before.guestCount, 25);
  assert.equal(details.requests[0]!.payload.after.guestCount, 30);
  assert.equal(details.requests[0]!.payload.after.notes, null);
  assert.equal(
    details.requests[0]!.payload.after.package!.addons[0].name,
    "Extra hour",
  );
  assert.equal(
    details.requests[0]!.payload.after.package!.addons[0].quantity,
    2,
  );
  assert.equal(details.requests[0]!.payload.plan, undefined);
  assert.equal(JSON.stringify(details).includes("Service note"), false);
  assert.equal(JSON.stringify(details).includes("Private day note"), false);
  assert.deepEqual(
    await list(await call(`${mine}?requestId=${created.id}`, stranger.cookie)),
    [],
  );
  assert.equal(
    (await request(await call(f.decision(created.id), f.manager, approve), 200))
      .status,
    "approved",
  );
  const updated = await readDay(f.booking, f.day);
  assert.equal(updated.status, "scheduled");
  assert.equal(updated.guestCount, 30);
  assert.equal(updated.notes, "Private day note");
  assert.equal(updated.services[0]!.notes, "Service note");
  assert.equal(updated.services[0]!.requestedHours, 4);
  assert.equal(
    (await request(await call(f.decision(created.id), f.manager, approve), 200))
      .status,
    "approved",
  );
});

test("whole-day date change requires availability and moves all selections once", async () => {
  const f = await fixture();
  const input = await editInput(f.booking, f.day);
  input.payload.day.date = "2027-03-16";
  input.payload.day.startsAt = "2027-03-16T17:00:00.000Z";
  input.payload.day.endsAt = "2027-03-16T21:00:00.000Z";
  input.payload.day.guestCount = 30;

  const created = await request(await call(f.submit, f.customer, input), 201);
  await json(await call(f.decision(created.id), f.manager, approve), 400);
  assert.equal((await persistedDay(f.day)).status, "scheduled");
  const decided = await request(
    await call(f.decision(created.id), f.manager, confirmMove),
    200,
  );
  assert.ok(decided.replacementDayId);
  assert.equal((await persistedDay(f.day)).status, "moved");
  const moved = await readDay(f.booking, decided.replacementDayId!);
  assert.equal(moved.date, "2027-03-16");
  assert.equal(moved.guestCount, 30);
  assert.equal(moved.services[0]!.notes, "Service note");
  assert.equal(moved.packageId, input.payload.day.packageId);
  assert.equal(moved.venueId, input.payload.day.venueId);
  assert.equal(moved.packageAddons[0]!.quantity, 2);
  assert.equal(
    moved.services[0]!.serviceId,
    input.payload.day.services[0]!.serviceId,
  );
  assert.equal(
    (
      await request(
        await call(f.decision(created.id), f.manager, confirmMove),
        200,
      )
    ).replacementDayId,
    decided.replacementDayId,
  );
});

test("whole-day proposals reject stale, invalid and no-op input; different-field edits outdate pending", async () => {
  const f = await fixture();
  const initial = await editInput(f.booking, f.day);
  await json(await call(f.submit, f.customer, initial), 409);
  await json(
    await call(f.submit, f.customer, {
      ...initial,
      payload: { day: { ...initial.payload.day, guestCount: -1 } },
    }),
    400,
  );
  await db
    .updateTable("event_days")
    .set({ setup: "Changed by organizer" })
    .where("id", "=", f.day)
    .execute();
  await json(
    await call(f.submit, f.customer, {
      ...initial,
      payload: { day: { ...initial.payload.day, guestCount: 32 } },
    }),
    409,
  );
  const fresh = await editInput(f.booking, f.day);
  fresh.payload.day.guestCount = 31;
  const created = await request(await call(f.submit, f.customer, fresh), 201);
  await db
    .updateTable("event_days")
    .set({ guest_count: 35 })
    .where("id", "=", f.day)
    .execute();
  await json(await call(f.decision(created.id), f.manager, approve), 409);
  const history = await list(
    await call(`${mine}?requestId=${created.id}`, f.customer),
  );
  assert.equal(history[0]!.status, "outdated");
  assert.equal((await persistedDay(f.day)).guest_count, 35);
});

test("whole-day decline preserves the day; requested edits save without a change request", async () => {
  const f = await fixture(undefined, undefined, undefined, "requested");
  const scheduled = await editInput(f.booking, f.day);
  scheduled.payload.day.guestCount = 30;
  const before = await persistedDay(f.day);
  const created = await request(
    await call(f.submit, f.customer, scheduled),
    201,
  );
  assert.equal(
    (await request(await call(f.decision(created.id), f.manager, decline), 200))
      .status,
    "declined",
  );
  assert.deepEqual(await persistedDay(f.day), before);
  await db
    .updateTable("event_days")
    .set({ notes: "Private requested note" })
    .where("id", "=", f.other)
    .execute();
  const requested = await editInput(f.booking, f.other);
  requested.payload.day.guestCount = 15;
  const path = `/booking-requests/${f.booking}/days/${f.other}/requested-change`;
  await json(await call(path, f.customer, requested), 200);
  assert.equal((await persistedDay(f.other)).guest_count, 15);
  assert.equal((await persistedDay(f.other)).notes, "Private requested note");
  await json(await call(path, f.customer, requested), 409);
  const rows = await db
    .selectFrom("event_day_change_requests")
    .select("id")
    .where("event_day_id", "=", f.other)
    .execute();
  assert.equal(rows.length, 0);
});

test("scheduled cancel checks an optional day revision", async () => {
  const f = await fixture();
  const initial = await editInput(f.booking, f.day);
  await db
    .updateTable("event_days")
    .set({ guest_count: 26 })
    .where("id", "=", f.day)
    .execute();
  await json(
    await call(f.submit, f.customer, {
      kind: "cancel",
      proposedDate: null,
      expectedUpdatedAt: initial.expectedUpdatedAt,
    }),
    409,
  );
  const current = await editInput(f.booking, f.day);
  await request(
    await call(f.submit, f.customer, {
      kind: "cancel",
      proposedDate: null,
      expectedUpdatedAt: current.expectedUpdatedAt,
    }),
    201,
  );
});

test("planning catalog requires the booking customer and excludes unpublished and other-organizer items", async () => {
  const f = await fixture();
  const stranger = await account();
  const other = await organizer();
  const packageAddons = [
    { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 200000 },
  ];
  const serviceAddons = [
    { id: "assistant", label: "Assistant", unit: "item", priceMinor: 50000 },
  ];
  const pkg = await insertPackageFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Published planning package",
    price: 5000,
    max_guests: 50,
    addons: JSON.stringify(packageAddons),
  });
  const service = await insertServiceFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Published planning service",
    description: "Planning fixture",
    published_at: new Date(),
    addons: JSON.stringify(serviceAddons),
  });
  const draft = await insertPackageFixture(db, {
    organizer_id: f.id,
    slug: randomUUID(),
    name: "Draft planning package",
    price: 5000,
    max_guests: 50,
    published_at: null,
  });
  const foreign = await insertServiceFixture(db, {
    organizer_id: other.id,
    slug: randomUUID(),
    name: "Other organizer service",
    description: "Other organizer fixture",
    published_at: new Date(),
  });
  const path = `/booking-requests/${f.booking}/planning-catalog`;
  await json(await call(path), 401);
  await json(await call(path, stranger.cookie), 404);
  const result = await json<{
    organizer: { id: string };
    items: Array<{
      id: string;
      collection: string;
      packageAddons?: unknown;
      serviceAddons?: unknown;
    }>;
  }>(await call(path, f.customer), 200);
  assert.equal(result.organizer.id, f.id);
  assert.deepEqual(
    result.items.find((item) => item.id === pkg.id)?.packageAddons,
    packageAddons,
  );
  assert.deepEqual(
    result.items.find((item) => item.id === service.id)?.serviceAddons,
    serviceAddons,
  );
  assert.equal(
    result.items.some((item) => item.id === draft.id),
    false,
  );
  assert.equal(
    result.items.some((item) => item.id === foreign.id),
    false,
  );
});

test("child-only changes outdate a whole-day proposal; another day does not", async () => {
  const f = await fixture();
  const input = await editInput(f.booking, f.day);
  input.payload.day.guestCount = 26;
  const first = await request(await call(f.submit, f.customer, input), 201);

  await db
    .updateTable("event_days")
    .set({ guest_count: 40 })
    .where("id", "=", f.other)
    .execute();
  assert.equal(
    (await request(await call(f.decision(first.id), f.manager, approve), 200))
      .status,
    "approved",
  );
  const childInput = await editInput(f.booking, f.day);
  childInput.payload.day.guestCount = 27;
  const childRequest = await request(
    await call(f.submit, f.customer, childInput),
    201,
  );
  await db
    .updateTable("event_days_services")
    .set({ requested_hours: 6 })
    .where("event_day_id", "=", f.day)
    .execute();
  await json(await call(f.decision(childRequest.id), f.manager, approve), 409);
  assert.equal(
    (
      await list(await call(`${mine}?requestId=${childRequest.id}`, f.customer))
    )[0]!.status,
    "outdated",
  );
  assert.equal(
    (await readDay(f.booking, f.day)).services[0]!.requestedHours,
    6,
  );

  const fresh = await editInput(f.booking, f.day);
  fresh.payload.day.guestCount = 27;
  const second = await request(await call(f.submit, f.customer, fresh), 201);
  assert.notEqual(second.id, childRequest.id);
  assert.equal(
    (await request(await call(f.decision(second.id), f.manager, approve), 200))
      .status,
    "approved",
  );
  const saved = await readDay(f.booking, f.day);
  assert.equal(saved.guestCount, 27);
  assert.equal(saved.services[0]!.requestedHours, 6);
});
