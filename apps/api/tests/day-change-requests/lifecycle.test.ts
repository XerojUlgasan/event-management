import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Status } from "../../src/controllers/booking-requests/schemas.js";
import { recordSubmissionAudit } from "../helpers/submitted-inquiry.js";
import { test } from "node:test";
import {
  mine,
  cancel,
  approve,
  decline,
  confirmMove,
  call,
  json,
  request,
  list,
  account,
  organizer,
  fixture,
  persistedDay,
  notified,
  persistedBooking,
  selections,
  db,
  pool,
  origin,
} from "../helpers/day-change-requests.js";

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

async function cancelBooking(bookingId: string, cookie: string) {
  return fetch(`${origin}/v1/booking-requests/${bookingId}/cancel`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "Plans changed" }),
    signal: AbortSignal.timeout(10_000),
  });
}

async function calendarCounts(organizerId: string, status?: Status) {
  const { listBookingRequestDailyCountsService } =
    await import("../../src/services/booking-requests/list-booking-request-daily-counts.js");
  const { user_id: managerId } = await db
    .selectFrom("organizer_memberships")
    .select("user_id")
    .where("organizer_id", "=", organizerId)
    .executeTakeFirstOrThrow();

  return listBookingRequestDailyCountsService(db, managerId, "2027-03", status);
}

async function activeSchedule(manager: string) {
  const body = await json<{ eventDays: { id: string }[] }>(
    await call("/organizer-operations/schedule?month=2027-03-01", manager),
    200,
  );

  return body.eventDays.map(({ id }) => id);
}

/** Reads the service: its admin route only serves single-organizer databases. */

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
    await import("../helpers/issue-261-fixtures.js");
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../../src/services/booking-requests/update-booking-status.js");
  const platform = await account("admin");

  await updateBookingStatusService(db, f.booking, platform.id, "cancelled");

  assert.deepEqual(await list(await call(mine, f.customer)), [
    { ...pending, status: "closed" },
  ]);
  await json(await call(f.decision(pending.id), f.manager, decline), 409);
});
