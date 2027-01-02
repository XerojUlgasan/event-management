import {
  revisePackageFixture,
  reviseVenueFixture,
  insertVenueFixture,
  insertPackageFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
} from "../helpers/catalog-versions.js";
import { overviewSchema } from "@event-management/contracts/organizer-overview";
import { recordSubmissionAudit } from "../helpers/submitted-inquiry.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Pool } from "pg";
import { createApiTestContext } from "../helpers/api-test-context.js";
import { createOrganizerOperationsHelpers } from "../helpers/organizer-operations.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";

let app: typeof import("../../src/app.js").app;
let edge: typeof import("../../src/edge/server.js").app;
let db: typeof import("../../src/db/client.js").db;
let pool: Pool;
let context: Awaited<ReturnType<typeof createApiTestContext>> | undefined;

const { account, call } = createOrganizerOperationsHelpers(() => ({
  db,
  pool,
  app,
}));

before(async () => {
  context = await createApiTestContext();
  ({ db, pool } = context);
  ({ app } = await import("../../src/app.js"));
  ({ app: edge } = await import("../../src/edge/server.js"));
});

after(async () => {
  await context?.cleanup();
});

test("booking confirmation rejects pending and stale offers and preserves retries", async () => {
  const organizer = await db
    .insertInto("organizers")
    .values({
      slug: `daily-confirm-${randomUUID()}`,
      name: "Daily confirmation",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const other = await db
    .insertInto("organizers")
    .values({
      slug: `daily-other-${randomUUID()}`,
      name: "Other organizer",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (const { id } of [organizer, other])
    await activateOrganizerSubscription(pool, id);

  const [manager, outsider, customer] = await Promise.all([
    account("admin", organizer.id),
    account("admin", other.id),
    account("customer"),
  ]);
  const booking = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      event_type: "Wedding",
      time_zone: "Asia/Manila",
      contact_name: "Customer",
      phone_number: "09123456789",
      submission_key: randomUUID(),
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await recordSubmissionAudit(pool, booking.id);
  await db
    .insertInto("conversations")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      booking_request_id: booking.id,
    })
    .execute();

  const [includedVenue, separateVenue] = await Promise.all(
    [
      {
        organizer_id: organizer.id,
        name: "Daily included venue",
        slug: `included-${randomUUID()}`,
      },
      {
        organizer_id: organizer.id,
        name: "Daily separate venue",
        slug: `separate-${randomUUID()}`,
      },
    ].map((row) => insertVenueFixture(db, row)),
  );

  assert.ok(includedVenue && separateVenue);
  const pkg = await insertPackageFixture(db, {
    organizer_id: organizer.id,
    name: "Daily package",
    duration_minutes: 180,
    addons: JSON.stringify([
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 10000 },
    ]),
    venue_id: includedVenue.id,
    slug: `daily-${randomUUID()}`,
    max_guests: 100,
    price: 1000,
  });
  const days = await db
    .insertInto("event_days")
    .values([
      {
        booking_request_id: booking.id,
        venue_kind: "included",
        event_date: new Date("2099-03-06T00:00:00Z"),
        starts_at: new Date("2099-03-06T15:00:00Z"),
        ends_at: new Date("2099-03-06T18:00:00Z"),
      },
      {
        booking_request_id: booking.id,
        venue_kind: "separate",
        event_date: new Date("2099-03-07T00:00:00Z"),
        starts_at: new Date("2099-03-07T02:00:00Z"),
        ends_at: new Date("2099-03-07T05:00:00Z"),
      },
    ])
    .returning("id")
    .execute();

  for (const day of days)
    await insertDayPackageFixture(db, {
      event_day_id: day.id,
      package_id: pkg.id,
      addon_quantities: JSON.stringify([{ addonId: "hour", quantity: 2 }]),
      added_by: "customer",
      notes: null,
    });

  await insertDayVenueFixture(db, {
    event_day_id: days[0]!.id,
    excess_minutes: 0,
    venue_id: includedVenue.id,
    added_by: "customer",
  });
  await insertDayVenueFixture(db, {
    event_day_id: days[1]!.id,
    excess_minutes: 120,
    venue_id: separateVenue.id,
    added_by: "customer",
  });
  const venueBreakdown = [
    { name: "Daily included venue", count: 1 },
    { name: "Daily separate venue", count: 1 },
  ];

  const overview = "/organizer-operations/overview?period=day&category=";
  await call(overview + "bookings", 401);
  await call(
    overview + "bookings",
    403,
    customer,
    undefined,
    manager.organizerSlug,
  );
  await call(
    overview + "bookings",
    403,
    outsider,
    undefined,
    manager.organizerSlug,
  );
  await call(overview + "invalid", 400, manager);

  for (const runtime of [app, edge]) {
    const summary = overviewSchema.parse(
      await call(
        overview + "bookings",
        200,
        manager,
        undefined,
        undefined,
        runtime,
      ),
    );
    assert.equal(summary.values.length, 24);
    assert.equal(
      summary.values.reduce((a, b) => a + b, 0),
      1,
    );
    assert.equal(summary.latest[0]?.id, booking.id);
    assert.deepEqual(summary.breakdown, [
      { name: "Packages", count: 2 },
      { name: "Venues", count: 2 },
    ]);
  }

  for (const period of ["day", "week", "month", "year"]) {
    for (const category of ["packages", "services", "venues", "events"]) {
      const result = overviewSchema.parse(
        await call(
          `/organizer-operations/overview?period=${period}&category=${category}`,
          200,
          manager,
        ),
      );
      assert.equal(
        result.values.reduce((a, b) => a + b, 0),
        category === "packages" || category === "venues" ? 2 : 0,
      );

      if (category === "venues")
        assert.deepEqual(result.breakdown, venueBreakdown);

      if (category === "packages") {
        assert.deepEqual(result.breakdown, [
          { name: "Daily package", count: 2 },
        ]);
        assert.equal(result.latest[0]?.id, pkg.id);
      }
    }
  }

  const workflowPath = `/organizer-operations/inquiries/${booking.id}/workflow`;

  for (const day of days) {
    const workflow = await call(workflowPath, 200, manager);
    await call(workflowPath, 200, manager, {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: {
        kind: "confirm_day",
        eventDayId: day.id,
      },
    });
  }

  const header = await db
    .insertInto("booking_quotations")
    .values({
      booking_request_id: booking.id,
      version: 1,
      created_by: manager.id,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const quotes: { id: string }[] = [];

  for (const [index, day] of days.entries()) {
    const { dailyBasis } =
      await import("../../src/services/quotations/daily-quotation.js");
    const basis = await dailyBasis(db, booking.id, day.id);
    const quote = await db
      .insertInto("event_days_quotations")
      .values({
        event_day_id: day.id,
        booking_quotation_id: header.id,
        reviewed_at: new Date(),
        day_snapshot: JSON.stringify({
          scopeRevision: basis!.scopeRevision,
          pricingRevision: basis!.pricingRevision,
          eventDate: index === 0 ? "2099-03-06" : "2099-03-07",
          guestCount: null,
          startsAt: null,
          endsAt: null,
          setup: null,
        }),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    quotes.push(quote);
  }

  const sentAt = new Date();
  await db
    .updateTable("booking_quotations")
    .set({ status: "sent", sent_at: sentAt })
    .where("id", "=", header.id)
    .execute();
  await db
    .updateTable("booking_quotations")
    .set({
      customer_response: "accepted",
      responded_by: customer.id,
      responded_at: new Date(),
    })
    .where("id", "=", header.id)
    .execute();

  await db
    .insertInto("event_days_quotation_reviews")
    .values({
      quotation_id: quotes[1]!.id,
      change_type: "schedule",
      changed_by: customer.id,
      previous_snapshot: JSON.stringify({}),
      current_snapshot: JSON.stringify({}),
      reviewed_at: null,
      reviewed_by: null,
    })
    .execute();
  const path = `/organizer-operations/inquiries/${booking.id}/confirmation`;
  await call(path, 404, outsider);
  const ready = await call(path, 200, manager);
  const pending = await call(path, 200, manager);
  assert.equal(ready.canConfirm, false);
  assert.equal(pending.canConfirm, false);
  assert.ok(
    pending.blockers.some(
      (blocker: { kind: string }) => blocker.kind === "review",
    ),
  );
  await call(path, 409, manager, {
    quotationId: quotes[1]!.id,
  });
  await call(path, 409, manager, {
    quotationId: quotes[1]!.id,
  });
  await db
    .updateTable("event_days_quotation_reviews")
    .set({
      reviewed_by: manager.id,
      reviewed_at: new Date(),
      status: "no_revision_needed",
    })
    .where("quotation_id", "=", quotes[1]!.id)
    .execute();
  const added = await db
    .insertInto("event_days")
    .values({ booking_request_id: booking.id, event_date: "2099-03-08" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await call(path, 409, manager, {
    quotationId: header.id,
  });
  await db.deleteFrom("event_days").where("id", "=", added.id).execute();
  const [first, retry] = await Promise.all([
    call(path, 200, manager, {
      quotationId: header.id,
    }),
    call(path, 200, manager, {
      quotationId: header.id,
    }),
  ]);
  assert.equal(first.confirmed.quotation.id, header.id);
  assert.deepEqual(retry, first);
  const persisted = await db
    .selectFrom("event_days")
    .select(["id", "status"])
    .where("booking_request_id", "=", booking.id)
    .execute();
  assert.equal(
    persisted.find((day) => day.id === days[0]!.id)?.status,
    "scheduled",
  );
  assert.equal(
    persisted.find((day) => day.id === days[1]!.id)?.status,
    "scheduled",
  );
  const briefs = await db
    .selectFrom("inquiry_event_briefs")
    .select(["event_day_id", "quotation_id"])
    .where("booking_request_id", "=", booking.id)
    .execute();
  assert.deepEqual(
    new Map(
      briefs.map(({ event_day_id, quotation_id }) => [
        event_day_id,
        quotation_id,
      ]),
    ),
    new Map(days.map(({ id }, index) => [id, quotes[index]!.id])),
  );
  const preparationPath = `/organizer-operations/inquiries/${booking.id}/preparation`;
  const preparation = await call(preparationPath, 200, manager);
  assert.deepEqual(
    preparation.days.map((day: { id: string }) => day.id),
    days.map(({ id }) => id),
  );
  await call(preparationPath, 404, outsider);
  const agenda = await call(
    `/organizer-operations/schedule?month=2099-03-01`,
    200,
    manager,
  );
  assert.ok(
    agenda.eventDays.some((day: { id: string }) => day.id === days[0]!.id),
  );
  assert.ok(
    agenda.eventDays.some((day: { id: string }) => day.id === days[1]!.id),
  );
  await revisePackageFixture(db, pkg.id, {
    name: "Renamed package",
    addons: "[]",
    duration_minutes: 240,
  });
  await reviseVenueFixture(db, includedVenue.id, { name: "Renamed venue" });
  await reviseVenueFixture(db, separateVenue.id, {
    name: "Renamed separate venue",
  });
  const workflow = await call(workflowPath, 200, manager);

  const confirmedDay = workflow.days.find(
    (day: { id: string }) => day.id === days[0]!.id,
  );

  assert.equal(confirmedDay.packageName, "Daily package");
  assert.equal(confirmedDay.packageVenueName, "Daily included venue");
  assert.equal(confirmedDay.venueId, includedVenue.id);
  assert.equal(confirmedDay.packageIncludedMinutes, 180);
  assert.equal(confirmedDay.packageAddons[0].quantity, 2);
  assert.equal(
    workflow.days.find((day: { id: string }) => day.id === days[1]!.id)
      .venueExcessMinutes,
    120,
  );
  assert.deepEqual(
    overviewSchema.parse(await call(overview + "venues", 200, manager))
      .breakdown,
    venueBreakdown,
  );
  const overviewBooking = overviewSchema.parse(
    await call(overview + "bookings", 200, manager),
  ).latest[0]!;
  assert.equal(overviewBooking.milestone, "booking_confirmed");
  assert.deepEqual(overviewBooking.eventDays.map((day) => day.status).sort(), [
    "scheduled",
    "scheduled",
  ]);
  assert.deepEqual(
    overviewSchema.parse(await call(overview + "packages", 200, manager))
      .breakdown,
    [{ name: "Daily package", count: 2 }],
  );
  assert.equal(
    workflow.days.find((day: { id: string }) => day.id === days[1]!.id)
      .packageName,
    "Daily package",
  );

  const beforeMove = await call(
    `${preparationPath}/days/${confirmedDay.id}/staff-link`,
    200,
    manager,
    { action: "create" },
  );
  const originalToken = new URL(beforeMove.url).hash.slice(1);

  const openTimeline = async (token: string, status: number) => {
    const response = await app.request("/v1/staff-timeline", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, status, await response.clone().text());

    return response.json();
  };

  await openTimeline(originalToken, 200);

  const moved = await call(workflowPath, 200, manager, {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: workflow.bookingRevision,
    action: {
      kind: "move_day",
      eventDayId: confirmedDay.id,
      day: {
        date: "2099-03-09",
        startsAt: "2099-03-09T23:30:00+08:00",
        endsAt: "2099-03-10T01:00:00+08:00",
        guestCount: confirmedDay.guestCount,
        packageId: confirmedDay.packageId,
        venueId: confirmedDay.venueId,
        setup: confirmedDay.setup,
        notes: confirmedDay.notes,
        services: [],
      },
    },
  });

  const original = moved.days.find(
    (day: { id: string }) => day.id === confirmedDay.id,
  );

  const replacement = moved.days.find(
    (day: { id: string }) => day.id === original.replacementEventDayId,
  );

  assert.equal(original.status, "moved");
  assert.equal(replacement.status, "scheduled");
  assert.equal(replacement.packageId, confirmedDay.packageId);
  assert.equal(replacement.date, "2099-03-09");
  assert.equal(replacement.endDate, "2099-03-10");
  assert.equal(
    (
      await db
        .selectFrom("event_days")
        .select("staff_link_token")
        .where("id", "=", replacement.id)
        .executeTakeFirstOrThrow()
    ).staff_link_token,
    null,
  );
  await openTimeline(originalToken, 404);
  const movedStaff = await call(
    `${preparationPath}/days/${replacement.id}/staff-link`,
    200,
    manager,
    { action: "create" },
  );
  const movedToken = new URL(movedStaff.url).hash.slice(1);
  assert.notEqual(movedToken, originalToken);
  const staff = await openTimeline(movedToken, 200);
  assert.equal(staff.day, "2099-03-09");
  assert.deepEqual(
    await db
      .selectFrom("inquiry_event_briefs")
      .select(["event_day_id", "quotation_id"])
      .where("booking_request_id", "=", booking.id)
      .execute(),
    briefs,
  );
});
