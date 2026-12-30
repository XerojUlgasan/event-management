import {
  insertPackageFixture,
  insertVenueFixture,
  insertServiceFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
  insertDayServiceFixture,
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

const approve = { decision: "approve" };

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
    day: day.id,
    other: other.id,
    submit: `/booking-requests/${booking.id}/days/${day.id}/change-requests`,
    decision: (id: string) => `${tenant.queue}/${id}/decision`,
  };
}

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
  assert.deepEqual(await list(await call(f.queue, f.manager)), [next, closed]);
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

test("daily venue limit warns before a reschedule approval and proceeds after acknowledgement", async () => {
  const tenant = await organizer();
  const venue = await insertVenueFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Limited venue",
    included_minutes: 300,
  });
  await pool.query("update venues set daily_booking_limit = 3 where id = $1", [
    venue.id,
  ]);

  const targetDate = "2027-04-10";

  async function scheduledBooking(date: string) {
    const customer = await account();
    const booking = await db
      .insertInto("booking_requests")
      .values({
        organizer_id: tenant.id,
        customer_id: customer.id,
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
        starts_at: `${date}T17:00:00Z`,
        ends_at: `${date}T18:00:00Z`,
        guest_count: 25,
        setup: "Reception",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await insertDayVenueFixture(db, {
      event_day_id: day.id,
      venue_id: venue.id,
      added_by: "organizer",
      notes: null,
      excess_minutes: 0,
    });

    return { booking: booking.id, customer: customer.cookie, day: day.id };
  }

  const packageWithVenue = await insertPackageFixture(db, {
    organizer_id: tenant.id,
    slug: randomUUID(),
    name: "Package with venue",
    venue_id: venue.id,
    price: 1000,
    max_guests: 100,
  });
  const dualSelection = await scheduledBooking(targetDate);
  const packageOnly = await scheduledBooking(targetDate);
  const overnight = await scheduledBooking(targetDate);

  for (const { day } of [dualSelection, packageOnly])
    await insertDayPackageFixture(db, {
      event_day_id: day,
      package_id: packageWithVenue.id,
      added_by: "organizer",
    });

  await db
    .deleteFrom("event_days_venue")
    .where("event_day_id", "=", packageOnly.day)
    .execute();

  await db
    .updateTable("event_days")
    .set({
      starts_at: "2027-04-10T23:30:00-04:00",
      ends_at: "2027-04-11T01:00:00-04:00",
    })
    .where("id", "=", overnight.day)
    .execute();

  for (const status of ["cancelled", "postponed"] as const) {
    const { day } = await scheduledBooking(targetDate);

    await db
      .updateTable("event_days")
      .set({ status })
      .where("id", "=", day)
      .execute();
  }

  const target = await scheduledBooking("2027-03-13");
  const submit = `/booking-requests/${target.booking}/days/${target.day}/change-requests`;
  const submitted = await request(
    await call(submit, target.customer, {
      kind: "reschedule",
      proposedDate: targetDate,
    }),
    201,
  );
  const decision = `${tenant.queue}/${submitted.id}/decision`;

  const warned = await json<{
    error: string;
    dailyCapacity: {
      venueId: string;
      date: string;
      count: number;
      limit: number;
      projectedCount: number;
      acknowledgement: string;
    }[];
  }>(await call(decision, tenant.manager, confirmMove), 409);
  assert.match(warned.error, /Daily booking limit reached/);
  assert.equal(warned.dailyCapacity.length, 1);
  assert.equal(warned.dailyCapacity[0]!.venueId, venue.id);
  assert.equal(warned.dailyCapacity[0]!.date, targetDate);
  assert.equal(warned.dailyCapacity[0]!.count, 3);
  assert.equal(warned.dailyCapacity[0]!.limit, 3);
  assert.equal(warned.dailyCapacity[0]!.projectedCount, 4);
  assert.equal((await persistedDay(target.day)).status, "scheduled");
  assert.deepEqual(
    (await list(await call(tenant.queue, tenant.manager))).map(
      ({ id, status }) => ({ id, status }),
    ),
    [{ id: submitted.id, status: "pending" }],
  );

  // A stale acknowledgement for a different advisory does not proceed.
  await json(
    await call(decision, tenant.manager, {
      ...confirmMove,
      acknowledgedDailyCapacity: ["stale-token"],
    }),
    409,
  );
  assert.equal((await persistedDay(target.day)).status, "scheduled");

  const approved = await request(
    await call(decision, tenant.manager, {
      ...confirmMove,
      acknowledgedDailyCapacity: [warned.dailyCapacity[0]!.acknowledgement],
    }),
    200,
  );
  assert.equal(approved.status, "approved");
  assert.ok(approved.replacementDayId);
  const replacement = await pool.query<{ status: string; date: string }>(
    "select status, event_date::text as date from event_days where id = $1",
    [approved.replacementDayId],
  );
  assert.deepEqual(replacement.rows[0], {
    status: "scheduled",
    date: targetDate,
  });

  async function venueCount(
    date: string,
    workspace: typeof tenant,
    scope = workspace.id,
  ) {
    return fetch(
      `${origin}/v1/organizer-operations/venues/${venue.id}/daily-capacity?date=${date}`,
      {
        headers: { Cookie: workspace.manager, "X-Organizer-Id": scope },
        signal: AbortSignal.timeout(10_000),
      },
    );
  }

  assert.equal(
    (await json<{ count: number }>(await venueCount("2027-03-13", tenant), 200))
      .count,
    0,
  );
  assert.equal(
    (await json<{ count: number }>(await venueCount(targetDate, tenant), 200))
      .count,
    4,
  );

  const unrelated = await organizer();
  const denied = await venueCount(targetDate, unrelated, tenant.id);
  const unknown = await venueCount(targetDate, unrelated);

  for (const [response, status] of [
    [denied, 403],
    [unknown, 404],
  ] as const) {
    const body = await json<Record<string, unknown>>(response, status);

    assert.equal("projectedCount" in body, false);
  }
});
