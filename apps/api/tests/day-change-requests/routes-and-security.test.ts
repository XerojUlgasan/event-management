import {
  insertServiceFixture,
  insertDayServiceFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { test } from "node:test";
import {
  mine,
  cancel,
  approve,
  decline,
  call,
  json,
  request,
  list,
  account,
  organizer,
  fixture,
  persistedDay,
  notified,
  db,
  pool,
  edge,
  origin,
} from "../helpers/day-change-requests.js";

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
    await import("../../src/data/booking-requests/list-booking-event-days.js");
  const { normalizeProposal, proposalPlan } =
    await import("../../src/services/booking-requests/day-change-proposals.js");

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
  } = await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../../src/services/booking-requests/day-change-requests.js");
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
