import {
  insertServiceFixture,
  insertDayServiceFixture,
  insertPackageServiceFixture,
  reviseServiceFixture,
  reviseVenueFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  mine,
  approve,
  call,
  json,
  request,
  list,
  organizer,
  fixture,
  persistedDay,
  db,
  pool,
} from "../helpers/day-change-requests.js";

test("same-price private venue approval outdates the accepted quote without erasing its response", async () => {
  const { createIssue261Fixtures } =
    await import("../helpers/issue-261-fixtures.js");
  const { submitDayChangeRequest, decideDayChangeRequest } =
    await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../../src/services/booking-requests/day-change-proposals.js");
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
    await import("../helpers/issue-261-fixtures.js");
  const { listBookingEventDaysData } =
    await import("../../src/data/booking-requests/list-booking-event-days.js");
  const { proposalPlan, normalizeProposal } =
    await import("../../src/services/booking-requests/day-change-proposals.js");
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
    await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../../src/services/booking-requests/day-change-requests.js");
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
    await import("../helpers/issue-261-fixtures.js");
  const { listBookingEventDaysData } =
    await import("../../src/data/booking-requests/list-booking-event-days.js");
  const { proposalPlan, normalizeProposal } =
    await import("../../src/services/booking-requests/day-change-proposals.js");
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
    await import("../helpers/issue-261-fixtures.js");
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
