import {
  insertPackageFixture,
  insertServiceFixture,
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
  account,
  organizer,
  fixture,
  persistedDay,
  selections,
  editInput,
  readDay,
  db,
} from "../helpers/day-change-requests.js";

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
