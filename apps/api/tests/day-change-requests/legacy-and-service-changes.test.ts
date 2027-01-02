import {
  insertServiceFixture,
  insertDayServiceFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  organizer,
  fixture,
  persistedDay,
  notified,
  persistedBooking,
  selections,
  editInput,
  readDay,
  db,
  pool,
} from "../helpers/day-change-requests.js";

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
    await import("../../src/services/booking-requests/day-change-requests.js");
  const { listBookingEventDaysData } =
    await import("../../src/data/booking-requests/list-booking-event-days.js");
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
    await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../helpers/issue-261-fixtures.js");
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
