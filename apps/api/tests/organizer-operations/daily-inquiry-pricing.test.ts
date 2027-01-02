import {
  insertPackageFixture,
  insertServiceFixture,
} from "../helpers/catalog-versions.js";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import {
  quotationPreparationSchema,
  bookingQuotationSchema,
} from "@event-management/contracts/quotations";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Pool } from "pg";
import { createApiTestContext } from "../helpers/api-test-context.js";
import { createOrganizerOperationsHelpers } from "../helpers/organizer-operations.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";

let app: typeof import("../../src/app.js").app;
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
});

after(async () => {
  await context?.cleanup();
});

test("storefront retries preserve daily requests and delivered quotes freeze prices across edits", async () => {
  const [studio, other] = await db
    .insertInto("organizers")
    .values([
      { name: "Cove Events", slug: "cove-events", published_at: new Date() },
      {
        name: "Valley Events",
        slug: "valley-events",
        published_at: new Date(),
      },
    ])
    .returning("id")
    .execute();

  for (const { id } of [studio, other])
    await activateOrganizerSubscription(pool, id);

  const [admin, otherAdmin, customer] = await Promise.all([
    account("admin", studio.id),
    account("admin", other.id),
    account("customer"),
  ]);
  const pkg = await insertPackageFixture(db, {
    organizer_id: studio.id,
    name: "Cove reception",
    slug: "cove-reception",
    addons: JSON.stringify([
      { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 10000 },
    ]),
    duration_minutes: 180,
    max_guests: 25,
    price: 15000,
    published_at: new Date(),
  });

  const [service, foreign] = await Promise.all(
    [studio, other].map(({ id }) =>
      insertServiceFixture(db, {
        organizer_id: id,
        name: "Acoustic music",
        slug: "acoustic-music",
        description: "A live acoustic set",
        pricing_mode: "base_excess",
        base_price_minor: 120000,
        included_minutes: 60,
        extra_hour_rate_minor: 120000,
        published_at: new Date(),
      }),
    ),
  );

  const path = `/organizers/${studio.id}/inquiries`;
  const requestedDay = {
    date: "2099-07-05",
    packageId: pkg.id,
    guestCount: 22,
    startsAt: "2099-07-05T10:00:00Z",
    endsAt: "2099-07-05T13:00:00Z",
    notes: "Use the garden for photos",
    services: [
      { serviceId: service.id, requestedHours: 3, notes: "After dinner" },
    ],
  };
  const input = {
    submissionKey: randomUUID(),
    eventType: "Reception",
    requestedDays: [requestedDay],
    timeZone: "Asia/Manila",
    contactName: "Pat Flores",
    phoneNumber: "09123456789",
    notes: "Keep the ramp clear",
    budget: "PHP 30000",
  };
  await call(path, 404, customer, {
    ...input,
    requestedDays: [{ ...requestedDay, services: [{ serviceId: foreign.id }] }],
  });
  await call(path, 400, customer, {
    ...input,
    requestedDays: [
      {
        ...requestedDay,
        services: [requestedDay.services[0], requestedDay.services[0]],
      },
    ],
  });
  const [receipt, retry] = await Promise.all([
    call(path, 201, customer, input),
    call(path, 201, customer, input),
  ]);
  assert.deepEqual(retry, receipt);
  const id = receipt.inquiryId;
  const desk = `/organizer-operations/inquiries/${id}`;
  const customerPath = `/booking-requests/${id}`;
  const { bookingRequest: original } = await call(customerPath, 200, customer);
  const { bookingRequest: internal } = await call(desk, 200, admin);
  const dayId = original.eventDays[0].id;
  assert.equal(original.eventDays[0].guestCount, 22);
  assert.equal(original.inquiryDetails.notes, input.notes);
  assert.equal(original.inquiryDetails.budget, input.budget);
  assert.equal(original.eventDays[0].packageId, pkg.id);
  assert.equal(original.eventDays[0].notes, null);
  assert.equal(original.eventDays[0].services[0].notes, null);
  assert.equal(internal.eventDays[0].notes, requestedDay.notes);
  assert.equal(internal.eventDays[0].services[0].notes, "After dinner");
  const rows = (
    await pool.query(
      `SELECT service_id, requested_hours::int AS hours, notes, added_by
       FROM event_days_services WHERE event_day_id = $1`,
      [dayId],
    )
  ).rows;
  assert.deepEqual(rows, [
    {
      service_id: service.id,
      notes: "After dinner",
      hours: 3,
      added_by: "customer",
    },
  ]);

  const prepare = async () =>
    quotationPreparationSchema.parse(
      (await call(`${desk}/quotations/prepare?eventDayId=${dayId}`, 200, admin))
        .preparation,
    );

  async function price(
    revisionReason: string | null = null,
    expectedPendingReviewIds: string[] = [],
  ) {
    const workflow = inquiryWorkflowSchema.parse(
      await call(`${desk}/workflow`, 200, admin),
    );

    if (
      !workflow.dayDecisions.find(({ eventDayId }) => eventDayId === dayId)
        ?.confirmedAt
    )
      await call(`${desk}/workflow`, 200, admin, {
        requestId: randomUUID(),
        expectedRevision: workflow.revision,
        expectedBookingRevision: workflow.bookingRevision,
        action: { kind: "confirm_day", eventDayId: dayId },
      });

    const current = await prepare();

    const { draft } = await call(`${desk}/quotations/draft`, 200, admin, {
      eventDayId: dayId,
      expectedScopeRevision: current.expectedScopeRevision,
      expectedPricingRevision: current.expectedPricingRevision,
      expectedDayUpdatedAt: current.expectedDayUpdatedAt,
      expectedDraftRevision: current.draft?.revision ?? null,
      currentOffer: current.currentOffer,
      revisionReason,
      reviewed: true,
      items: current.items.map(({ item }) => item),
    });

    return {
      requestId: randomUUID(),
      days: [
        {
          eventDayId: dayId,
          expectedDraftRevision: draft.revision,
          expectedPendingReviewIds,
        },
      ],
      expiryDays: 7,
      downPayment: null,
    };
  }
  const sendPath = `${desk}/quotations/send`;
  const first = bookingQuotationSchema.parse(
    (await call(sendPath, 200, admin, await price())).quotation,
  );
  assert.equal(first.days[0]?.eventDayId, dayId);
  assert.equal(first.totalAmountMinor, 1_860_000);
  assert.equal(
    first.days[0]?.items.find(({ type }) => type === "service")?.totalHours,
    3,
  );
  assert.equal(JSON.stringify(first).includes("After dinner"), false);

  const workflow = inquiryWorkflowSchema.parse(
    await call(`${desk}/workflow`, 200, admin),
  );
  const day = workflow.days[0]!;
  const edit = {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: workflow.bookingRevision,
    action: {
      kind: "save_day",
      eventDayId: dayId,
      day: {
        date: day.date,
        startsAt: day.startsAt,
        endsAt: day.endsAt,
        guestCount: 30,
        setup: day.setup,
        notes: day.notes,
        venueId: day.venueId,
        packageId: day.packageId,
        services: [
          { serviceId: service.id, requestedHours: 4, notes: "After dinner" },
        ],
      },
    },
  };
  await call(`${desk}/workflow`, 404, otherAdmin, edit);
  await call(`${desk}/workflow`, 200, admin, edit);
  await call(`${desk}/workflow`, 409, admin, {
    ...edit,
    requestId: randomUUID(),
  });
  const current = (await call(desk, 200, admin)).bookingRequest;
  assert.deepEqual(current.inquiryDetails, original.inquiryDetails);
  assert.equal(current.eventDays[0].date, requestedDay.date);
  assert.equal(current.eventDays[0].id, dayId);
  assert.equal(current.eventDays[0].guestCount, 30);
  assert.equal(current.eventDays[0].services[0].requestedHours, 4);
  assert.equal(current.eventDays[0].services[0].notes, "After dinner");
  const customerReadback = (await call(customerPath, 200, customer))
    .bookingRequest;
  assert.equal(customerReadback.eventDays[0].guestCount, 30);
  assert.equal(customerReadback.eventDays[0].notes, null);
  assert.equal(customerReadback.eventDays[0].services[0].notes, null);

  const pending = await db
    .selectFrom("event_days_quotation_reviews")
    .select(["id", "change_type"])
    .where("quotation_id", "=", first.days[0]!.id)
    .where("status", "=", "pending")
    .execute();
  assert.deepEqual(pending.map(({ change_type }) => change_type).sort(), [
    "guest_count",
    "service",
  ]);

  const revision = await price(
    "Revised headcount and service hours",
    pending.map(({ id }) => id),
  );

  const threadPath = `/messages/conversations/${receipt.conversationId}`;
  const beforeMessages = (await call(threadPath, 200, customer)).messages;
  const originalQuote = (await call(`/quotations/${first.id}`, 200, customer))
    .quotation;
  await pool.query(`
    CREATE FUNCTION reject_test_milestone() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'delivery unavailable'; END $$;
    CREATE TRIGGER reject_test_milestone BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.quotation_id IS NOT NULL) EXECUTE FUNCTION reject_test_milestone();
  `);

  try {
    await call(sendPath, 500, admin, revision);
    assert.deepEqual(
      (await call(threadPath, 200, customer)).messages,
      beforeMessages,
    );
    assert.deepEqual(
      (await call(`/quotations/${first.id}`, 200, customer)).quotation,
      originalQuote,
    );
    assert.deepEqual(
      await db
        .selectFrom("event_days_quotation_reviews")
        .select(["id", "change_type"])
        .where("quotation_id", "=", first.days[0]!.id)
        .where("status", "=", "pending")
        .orderBy("id")
        .execute(),
      pending.sort((a, b) => a.id.localeCompare(b.id)),
    );
  } finally {
    await pool.query(
      "DROP TRIGGER reject_test_milestone ON messages; DROP FUNCTION reject_test_milestone()",
    );
  }

  const revised = bookingQuotationSchema.parse(
    (await call(sendPath, 200, admin, revision)).quotation,
  );
  assert.equal(revised.previousQuotationId, first.id);
  assert.equal(revised.totalAmountMinor, 2_030_000);
  assert.equal(
    revised.days[0]?.items.find(({ type }) => type === "service")?.totalHours,
    4,
  );
  const outdated = bookingQuotationSchema.parse(
    (await call(`/quotations/${first.id}`, 200, customer)).quotation,
  );
  assert.equal(outdated.status, "outdated");
  assert.equal(outdated.totalAmountMinor, first.totalAmountMinor);
  assert.deepEqual(outdated.days[0]?.items, first.days[0]?.items);
  const stored = await db
    .selectFrom("event_days")
    .select(["id", "guest_count", "status"])
    .where("booking_request_id", "=", id)
    .execute();
  assert.deepEqual(stored, [
    { id: dayId, guest_count: 30, status: "requested" },
  ]);
});
