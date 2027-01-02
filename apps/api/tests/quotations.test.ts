import {
  insertServiceFixture,
  insertDayServiceFixture,
  reviseServiceFixture,
  insertPackageFixture,
  insertPackageServiceFixture,
  insertDayPackageFixture,
  insertVenueFixture,
  insertDayVenueFixture,
  revisePackageFixture,
  reviseVenueFixture,
} from "./helpers/catalog-versions.js";
import "dotenv/config";
import { priceBookingDay } from "@event-management/contracts/booking-day-price";
import { chatMessageSchema } from "@event-management/contracts/messages";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type {
  QuotationItem,
  QuotationPreparation,
} from "@event-management/contracts/quotations";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import { hashSessionToken } from "../src/utils/session.js";
import {
  grantLegacyAdmin,
  prepareLegacyOrganizer,
} from "./helpers/legacy-admin-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { testOrganizerId } from "./helpers/test-organizer.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";

const database = `em_quote_test_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;
let adminCookie: string;
let customerCookie: string;
let otherCookie: string;
let foreignAdminCookie: string;
let foreignOrganizerId: string;
let customerId: string;
let adminId: string;
let serviceId: string;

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
  adminPool = new Pool({ ...connection, database: process.env.DB_NAME });
  await adminPool.query(`CREATE DATABASE "${database}"`);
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
    const id = randomUUID(),
      token = randomUUID();
    await pool.query(
      "insert into users (id, email, display_name, password_hash, role) values ($1,$2,$3,'unused',$4)",
      [id, `${id}@example.test`, role, role],
    );
    await pool.query(
      "insert into sessions (user_id, token_hash, expires_at) values ($1,$2,now() + interval '1 hour')",
      [id, hashSessionToken(token)],
    );

    if (role === "admin") await grantLegacyAdmin(pool, id);

    return { id, cookie: `em_session=${token}` };
  }
  const admin = await session("admin");
  adminId = admin.id;
  adminCookie = admin.cookie;
  const customer = await session("customer");
  customerId = customer.id;
  customerCookie = customer.cookie;
  otherCookie = (await session("customer")).cookie;
  foreignOrganizerId = randomUUID();
  await pool.query(
    "insert into organizers (id, slug, name, published_at) values ($1,$2,'Foreign organizer',now())",
    [foreignOrganizerId, `foreign-${foreignOrganizerId}`],
  );
  await activateOrganizerSubscription(pool, foreignOrganizerId);
  const foreignAdmin = await session("customer");
  foreignAdminCookie = foreignAdmin.cookie;
  await pool.query("update users set role='admin' where id=$1", [
    foreignAdmin.id,
  ]);
  await pool.query(
    "insert into organizer_memberships (organizer_id,user_id,role) values ($1,$2,'admin')",
    [foreignOrganizerId, foreignAdmin.id],
  );
  serviceId = randomUUID();
  await insertServiceFixture(db, {
    id: serviceId,
    organizer_id: testOrganizerId,
    slug: `dj-${serviceId}`,
    name: "DJ",
    description: "Music",
    pricing_mode: "base_excess",
    base_price_minor: 500000,
    included_minutes: 240,
    extra_hour_rate_minor: 50000,
  });
});

after(async () => {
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

async function repinQuoteDaySelection(
  bookingId: string,
  eventDayId: string,
  kind: "package" | "venue",
  itemId: string,
) {
  const path = `/organizer-operations/inquiries/${bookingId}`;
  const state = await read(await call(`${path}/workflow`), 200);

  const day = state.days.find(({ id }: { id: string }) => id === eventDayId);

  assert.ok(day);

  return read(
    await call(`${path}/use-latest-version`, "POST", {
      eventDayId,
      kind,
      itemId,
      expectedDayUpdatedAt: day.updatedAt,
    }),
    200,
  );
}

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
      "x-organizer-id":
        cookie === foreignAdminCookie ? foreignOrganizerId : testOrganizerId,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number): Promise<any> {
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

async function fixture(withConversation = true) {
  const bookingId = randomUUID(),
    friday = randomUUID(),
    saturday = randomUUID();
  await pool.query(
    "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1,$2,$3,'Wedding','Asia/Manila','Customer','09123456789',now())",
    [bookingId, testOrganizerId, customerId],
  );
  await pool.query(
    "insert into event_days (id, booking_request_id, event_date, starts_at, ends_at) values ($1,$3,'2099-01-01','2099-01-01 08:00Z','2099-01-01 10:00Z'),($2,$3,'2099-01-02','2099-01-02 08:00Z','2099-01-02 10:00Z')",
    [friday, saturday, bookingId],
  );
  await Promise.all([
    insertDayServiceFixture(db, {
      event_day_id: friday,
      service_id: serviceId,
      requested_hours: 6,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: saturday,
      service_id: serviceId,
      requested_hours: 3,
      added_by: "customer",
    }),
  ]);

  if (withConversation)
    await pool.query(
      "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
      [testOrganizerId, bookingId, customerId],
    );

  return { bookingId, friday, saturday };
}

async function prepare(
  bookingId: string,
  dayId: string,
): Promise<QuotationPreparation> {
  return (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/prepare?eventDayId=${dayId}`,
      ),
      200,
    )
  ).preparation;
}

function draftInput(preparation: QuotationPreparation, reviewed = true) {
  return {
    eventDayId: preparation.eventDayId,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
    currentOffer: preparation.currentOffer,
    expectedDraftRevision: preparation.draft?.revision ?? null,
    revisionReason: preparation.draft?.revisionReason ?? null,
    items: preparation.draft?.items ?? preparation.items.map((i) => i.item),
    reviewed,
  };
}

function prefix(bookingId: string) {
  return `/organizer-operations/inquiries/${bookingId}/quotations`;
}

async function saveDay(bookingId: string, dayId: string, reviewed = true) {
  const input = draftInput(await prepare(bookingId, dayId), reviewed);
  const { draft } = await read(
    await call(`${prefix(bookingId)}/draft`, "POST", input),
    200,
  );

  return draft as QuotationPreparation["draft"] & {};
}

async function sendInput(
  bookingId: string,
  dayIds: string[],
  reviews: Record<string, string[]> = {},
) {
  // The booking quotation suite exercises day confirmation through the API.
  await pool.query(
    `update event_days d set decision_at=now(), decision_by=(
       select user_id from organizer_memberships where organizer_id=b.organizer_id and role='admin' limit 1
     ), decision_snapshot=public.event_day_decision_scope(d.id)
     from booking_requests b where b.id=d.booking_request_id and d.id=any($1::uuid[])
       and d.status='requested' and d.decision_at is null`,
    [dayIds],
  );

  const days = await Promise.all(
    dayIds.map(async (eventDayId) => {
      const preparation = await prepare(bookingId, eventDayId);
      assert.ok(preparation.draft);

      return {
        eventDayId,
        expectedDraftRevision: preparation.draft.revision,
        expectedPendingReviewIds: reviews[eventDayId] ?? [],
      };
    }),
  );

  return {
    requestId: randomUUID(),
    days,
    downPayment: null,
    expiryDays: null,
  };
}

async function ready(bookingId: string, dayIds: string[]) {
  for (const day of dayIds) await saveDay(bookingId, day);

  return sendInput(bookingId, dayIds);
}

async function persistedState(bookingId: string) {
  const headers = await pool.query(
    "select * from booking_quotations where booking_request_id=$1 order by version",
    [bookingId],
  );
  const days = await pool.query(
    "select q.* from event_days_quotations q join booking_quotations h on h.id=q.booking_quotation_id where h.booking_request_id=$1 order by q.id",
    [bookingId],
  );
  const items = await pool.query(
    "select i.* from event_days_quotations_items i join event_days_quotations q on q.id=i.quotation_id join booking_quotations h on h.id=q.booking_quotation_id where h.booking_request_id=$1 order by i.id",
    [bookingId],
  );
  const delivery = await pool.query(
    "select (select count(*)::int from messages where quotation_id in (select id from booking_quotations where booking_request_id=$1)) as messages, (select count(*)::int from notifications where source_event_id in (select id from booking_quotations where booking_request_id=$1)) as notifications, (select count(*)::int from audit_events where action='quotation.sent' and entity_id in (select id from booking_quotations where booking_request_id=$1)) as audits",
    [bookingId],
  );

  return {
    headers: headers.rows,
    days: days.rows,
    items: items.rows,
    delivery: delivery.rows[0],
  };
}

async function fridayEdit(
  bookingId: string,
  friday: string,
  patch: { setup?: string | null; notes?: string | null } = {
    setup: "Friday stage",
  },
) {
  const workflowPath = `/organizer-operations/inquiries/${bookingId}/workflow`;
  const workflow = inquiryWorkflowSchema.parse(
    await read(await call(workflowPath), 200),
  );

  const day = workflow.days.find(({ id }) => id === friday);

  assert.ok(day);

  return () =>
    call(workflowPath, "POST", {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: {
        kind: "save_day",
        eventDayId: friday,
        day: {
          date: day.date,
          startsAt: day.startsAt,
          endsAt: day.endsAt,
          guestCount: day.guestCount,
          venueId: day.venueId,
          packageId: day.packageId,
          setup: day.setup,
          notes: day.notes,
          ...patch,
        },
      },
    });
}

test("booking offer retains daily prices, sends once, and isolates customer and organizer", async () => {
  const { bookingId, friday, saturday } = await fixture();
  assert.equal(
    (await prepare(bookingId, friday)).items
      .map(({ amountMinor }) => amountMinor)
      .reduce((sum, amount) => (sum ?? 0) + (amount ?? 0), 0),
    600000,
  );
  assert.equal(
    (await prepare(bookingId, saturday)).items[0]?.amountMinor,
    500000,
  );
  const input = {
    ...(await ready(bookingId, [friday, saturday])),
    downPayment: { type: "percentage", value: 25 },
    expiryDays: 7,
  };
  await read(
    await call(`${prefix(bookingId)}/send`, "POST", {
      ...input,
      terms: "obsolete",
    }),
    400,
  );
  const sent = (
    await read(await call(`${prefix(bookingId)}/send`, "POST", input), 200)
  ).quotation;
  assert.equal("terms" in sent, false);
  const retry = (
    await read(await call(`${prefix(bookingId)}/send`, "POST", input), 200)
  ).quotation;
  assert.equal(retry.id, sent.id);
  assert.equal(sent.version, 1);
  assert.equal(sent.totalAmountMinor, 1100000);
  assert.equal(sent.downPaymentMinor, 275000);
  assert.equal(sent.expiryDays, 7);
  assert.deepEqual(
    sent.days.map((d: any) => [d.eventDayId, d.totalAmountMinor]).sort(),
    [
      [friday, 600000],
      [saturday, 500000],
    ].sort(),
  );
  const state = await persistedState(bookingId);
  assert.equal(state.headers.length, 1);
  assert.equal(state.days.length, 2);
  assert.deepEqual(state.delivery, {
    messages: 1,
    notifications: 1,
    audits: 1,
  });
  const { conversations } = await read(
    await call(
      `/messages/conversations?bookingRequestId=${bookingId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  const last = chatMessageSchema.parse(conversations[0].lastMessage);
  assert.equal(last.quotationId, sent.id);
  const { messages } = await read(
    await call(
      `/messages/conversations/${conversations[0].id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(
    chatMessageSchema
      .array()
      .parse(messages)
      .filter((m) => m.quotationId === sent.id).length,
    1,
  );

  try {
    await reviseServiceFixture(db, serviceId, {
      name: "Renamed DJ",
      base_price_minor: 900000,
    });
    const history = await read(
      await call(
        `/booking-requests/${bookingId}/quotations`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    );
    assert.equal(history.bookingRequestId, bookingId);
    assert.equal(history.quotations[0].days[0].items[0].name, "DJ");
    assert.equal(history.currentOffer.canRespond, true);
  } finally {
    await reviseServiceFixture(db, serviceId, {
      name: "DJ",
      base_price_minor: 500000,
    });
  }

  await read(
    await call(`/quotations/${sent.id}`, "GET", undefined, otherCookie),
    404,
  );
  await read(
    await call(
      `${prefix(bookingId)}/prepare?eventDayId=${friday}`,
      "GET",
      undefined,
      foreignAdminCookie,
    ),
    404,
  );
  await read(
    await call(`${prefix(bookingId)}/send`, "POST", input, foreignAdminCookie),
    404,
  );
  await read(
    await call(`${prefix(bookingId)}/send`, "POST", {
      ...input,
      expiryDays: 14,
    }),
    409,
  );
});

test("missing conversation rolls back delivery and preserves private draft", async () => {
  const { bookingId, friday, saturday } = await fixture(false);
  const input = await ready(bookingId, [friday, saturday]);
  const before = await persistedState(bookingId);
  await read(await call(`${prefix(bookingId)}/send`, "POST", input), 409);
  assert.deepEqual(await persistedState(bookingId), before);
});

test("all active days must be reviewed and stale day blocks the whole send", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await saveDay(bookingId, friday);
  const saturdayDraft = await saveDay(bookingId, saturday, false);
  const input = await sendInput(bookingId, [friday, saturday]);
  const before = await persistedState(bookingId);
  const unreviewed = await read(
    await call(`${prefix(bookingId)}/send`, "POST", input),
    409,
  );
  assert.equal(unreviewed.code, "quotation_day_changed");
  assert.equal(unreviewed.resourceId, saturday);
  const missing = await read(
    await call(`${prefix(bookingId)}/send`, "POST", {
      ...input,
      days: [input.days[0]],
    }),
    409,
  );
  assert.equal(missing.code, "quotation_days_changed");
  assert.equal(missing.resourceId, undefined);
  assert.deepEqual(await persistedState(bookingId), before);
  assert.equal(saturdayDraft.reviewedAt, null);
  await saveDay(bookingId, saturday);
  const reviewed = await sendInput(bookingId, [friday, saturday]);
  const edit = await fridayEdit(bookingId, friday);
  await read(await edit(), 200);
  const afterEdit = await persistedState(bookingId);
  const unconfirmed = await read(
    await call(`${prefix(bookingId)}/send`, "POST", reviewed),
    409,
  );
  assert.equal(unconfirmed.code, "quotation_day_changed");
  assert.equal(unconfirmed.resourceId, friday);
  const staleFriday = await prepare(bookingId, friday);
  assert.equal(staleFriday.draft?.reviewedAt, null);
  assert.equal(staleFriday.draftNeedsRefresh, true);
  const unchangedSaturday = await prepare(bookingId, saturday);
  assert.ok(unchangedSaturday.draft?.reviewedAt);
  assert.equal(unchangedSaturday.draftNeedsRefresh, false);
  assert.deepEqual(await persistedState(bookingId), afterEdit);

  const afterConfirmation = await sendInput(bookingId, [friday, saturday]);
  const changedScope = await read(
    await call(`${prefix(bookingId)}/send`, "POST", afterConfirmation),
    409,
  );
  assert.equal(changedScope.code, "quotation_day_changed");
  assert.equal(changedScope.resourceId, friday);
  assert.match(changedScope.error, /Review the draft again/);
  assert.deepEqual(await persistedState(bookingId), afterEdit);
});

for (const format of ["current", "older", "bundled"] as const) {
  test(`day Notes retain the reviewed ${format} draft and its send revision`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    const input = await ready(bookingId, [friday, saturday]);

    if (format !== "current") {
      await pool.query(
        `update event_days_quotations
         set day_snapshot = day_snapshot - 'materialScopeRevision'
         where event_day_id = $1`,
        [friday],
      );
    }

    if (format === "bundled") {
      await pool.query(
        `update event_days_quotations
         set day_snapshot = day_snapshot - 'linePricingVersion'
         where event_day_id = $1`,
        [friday],
      );
      const { dailyBasis } = await import(
        "../src/services/quotations/daily-quotation.js"
      );
      const basis = await dailyBasis(db, bookingId, friday);
      assert.ok(basis?.legacyScopeRevision && basis.legacyPricingRevision);
      await pool.query(
        `update event_days_quotations
         set day_snapshot = day_snapshot || jsonb_build_object(
           'scopeRevision', $2::text, 'pricingRevision', $3::text
         )
         where event_day_id = $1`,
        [friday, basis.legacyScopeRevision, basis.legacyPricingRevision],
      );
      assert.ok(basis.draft);
      // An older writer folded the base and excess-hour price into one line.
      const bundled = await pool.query(
        `update event_days_quotations_items as base
         set fixed_price_minor = base.fixed_price_minor + extra.fixed_price_minor,
             unit_price_minor = base.fixed_price_minor + extra.fixed_price_minor
         from event_days_quotations_items as extra
         where base.quotation_id = $1 and extra.quotation_id = base.quotation_id
           and base.part = 'base' and extra.part = 'hours'`,
        [basis.draft.id],
      );
      assert.equal(bundled.rowCount, 1);
      await pool.query(
        "delete from event_days_quotations_items where quotation_id = $1 and part = 'hours'",
        [basis.draft.id],
      );
    }

    const before = await prepare(bookingId, friday);
    const otherBefore = await prepare(bookingId, saturday);
    assert.ok(before.draft?.reviewedAt);
    assert.ok(otherBefore.draft?.reviewedAt);
    const edit = await fridayEdit(bookingId, friday, {
      notes: "Use the side door",
    });
    await read(await edit(), 200);

    const after = await prepare(bookingId, friday);
    assert.notEqual(after.expectedDayUpdatedAt, before.expectedDayUpdatedAt);
    assert.notEqual(after.expectedScopeRevision, before.expectedScopeRevision);
    assert.equal(after.expectedPricingRevision, before.expectedPricingRevision);
    assert.deepEqual(after.draft, before.draft);
    assert.equal(after.draftNeedsRefresh, false);
    assert.deepEqual(
      (await prepare(bookingId, saturday)).draft,
      otherBefore.draft,
    );
    await read(
      await call(`${prefix(bookingId)}/draft`, "POST", {
        ...draftInput(after),
        expectedDayUpdatedAt: before.expectedDayUpdatedAt,
      }),
      409,
    );

    const sent = await read(
      await call(`${prefix(bookingId)}/send`, "POST", input),
      200,
    );
    assert.equal(sent.quotation.days.length, 2);
    assert.equal(sent.quotation.canRespond, true);

    const sentDay = sent.quotation.days.find(
      (day: { eventDayId: string }) => day.eventDayId === friday,
    );

    assert.deepEqual(
      sentDay.items.map(({ amountMinor: _, ...item }: QuotationItem) => item),
      before.draft.items,
    );
  });
}

for (const reviewed of [true, false]) {
  test(`day Notes do not refresh a ${reviewed ? "reviewed" : "never-reviewed"} draft whose pricing differs`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    await saveDay(bookingId, friday, reviewed);
    await saveDay(bookingId, saturday);
    const input = await sendInput(bookingId, [friday, saturday]);
    assert.equal((await prepare(bookingId, friday)).draftNeedsRefresh, false);
    await pool.query(
      `update event_days_quotations
       set day_snapshot = (day_snapshot - 'materialScopeRevision')
         || jsonb_build_object('pricingRevision', $2::text)
       where event_day_id = $1`,
      [friday, "0".repeat(64)],
    );
    const before = await prepare(bookingId, friday);
    assert.equal(before.draft?.reviewedAt, null);
    assert.equal(before.draftNeedsRefresh, true);

    const edit = await fridayEdit(bookingId, friday, {
      notes: "Use the side door",
    });
    await read(await edit(), 200);
    const after = await prepare(bookingId, friday);
    assert.equal(after.draft?.reviewedAt, null);
    assert.equal(after.draftNeedsRefresh, true);
    const result = await read(
      await call(`${prefix(bookingId)}/send`, "POST", input),
      409,
    );
    assert.equal(result.code, "quotation_day_changed");
    assert.equal(result.resourceId, friday);
    assert.match(
      result.error,
      reviewed ? /Review the draft again/ : /not reviewed/,
    );
  });
}

test("draft edits retain identity, reject stale revisions and catalog price changes", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const initial = draftInput(await prepare(bookingId, friday));
  const first = (
    await read(await call(`${prefix(bookingId)}/draft`, "POST", initial), 200)
  ).draft;
  const state = await persistedState(bookingId);
  assert.equal(state.headers.length, 1);
  assert.equal(state.headers[0].status, "draft");
  await read(
    await call(
      `/quotations/${state.headers[0].id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
  );
  const edit = {
    ...initial,
    expectedDraftRevision: first.revision,
    items: first.items,
    revisionReason: "Updated arrangements",
  };
  const second = (
    await read(await call(`${prefix(bookingId)}/draft`, "POST", edit), 200)
  ).draft;
  assert.notEqual(second.revision, first.revision);
  assert.equal(second.revisionReason, "Updated arrangements");
  assert.equal(second.items[0].id, first.items[0].id);
  await read(await call(`${prefix(bookingId)}/draft`, "POST", edit), 409);

  const altered = {
    ...draftInput(await prepare(bookingId, friday)),
    items: second.items.map((i: any) => ({
      ...i,
      fixedPriceMinor: i.fixedPriceMinor + 1,
    })),
  };

  await read(await call(`${prefix(bookingId)}/draft`, "POST", altered), 400);
  await saveDay(bookingId, saturday);
  const sent = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await sendInput(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  assert.equal(sent.id, state.headers[0].id);
  assert.equal(sent.version, 1);
  assert.equal(
    sent.days.find((d: any) => d.eventDayId === friday).items[0].id,
    first.items[0].id,
  );
});

test("simultaneous sends produce one replacement and one set of deliveries", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const original = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  const revision = await ready(bookingId, [friday, saturday]);
  const before = await persistedState(bookingId);

  const responses = await Promise.all(
    [revision, { ...revision, requestId: randomUUID() }].map((input) =>
      call(`${prefix(bookingId)}/send`, "POST", input),
    ),
  );

  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);

  const winner = (await responses.find((r) => r.status === 200)!.json())
    .quotation;

  assert.equal(winner.previousQuotationId, original.id);
  assert.equal(winner.version, 2);
  const after = await persistedState(bookingId);
  assert.deepEqual(
    after.headers.map((q) => q.status),
    ["superseded", "sent"],
  );
  assert.deepEqual(
    after.items.filter((i) => before.items.some((old) => old.id === i.id)),
    before.items,
  );
  assert.deepEqual(after.delivery, {
    messages: 2,
    notifications: 2,
    audits: 2,
  });
});

test("pending reviews survive draft save, stale keep and failed revision delivery", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const original = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;

  const originalDay = original.days.find((d: any) => d.eventDayId === friday);

  const reviewId = randomUUID();
  await pool.query(
    "insert into event_days_quotation_reviews (id, quotation_id, change_type, previous_snapshot, current_snapshot, changed_by) values ($1,$2,'venue',$3,$4,$5)",
    [
      reviewId,
      originalDay.id,
      JSON.stringify({ name: "Garden" }),
      JSON.stringify({ name: "Ballroom" }),
      adminId,
    ],
  );
  const comparison = await read(
    await call(`${prefix(bookingId)}/comparison?eventDayId=${friday}`),
    200,
  );
  assert.equal(comparison.reviews[0].id, reviewId);
  await saveDay(bookingId, friday);
  await saveDay(bookingId, saturday);
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [reviewId],
      )
    ).rows[0].status,
    "pending",
  );
  const edit = await fridayEdit(bookingId, friday);
  await read(await edit(), 200);
  const later = (
    await pool.query(
      "select id from event_days_quotation_reviews where quotation_id=$1 and change_type='setup'",
      [originalDay.id],
    )
  ).rows[0];
  assert.ok(later);
  const outdated = await read(
    await call(`${prefix(bookingId)}/comparison?eventDayId=${friday}`),
    200,
  );
  assert.equal(outdated.quotation.status, "outdated");
  assert.deepEqual(
    outdated.reviews.map(({ id }: { id: string }) => id).sort(),
    [reviewId, later.id].sort(),
  );
  await read(
    await call(`${prefix(bookingId)}/keep`, "POST", {
      eventDayId: friday,
      quotationId: originalDay.id,
      expectedQuotationUpdatedAt: outdated.quotation.updatedAt,
      expectedPendingReviewIds: [reviewId, later.id],
    }),
    409,
  );
  await read(
    await call(`${prefix(bookingId)}/keep`, "POST", {
      eventDayId: friday,
      quotationId: originalDay.id,
      expectedQuotationUpdatedAt: comparison.quotation.updatedAt,
      expectedPendingReviewIds: [reviewId],
    }),
    409,
  );
  assert.deepEqual(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where quotation_id=$1 order by id",
        [originalDay.id],
      )
    ).rows.map((r) => r.status),
    ["pending", "pending"],
  );
  await saveDay(bookingId, friday);
  const revision = await sendInput(bookingId, [friday, saturday], {
    [friday]: [reviewId, later.id],
  });
  const before = await persistedState(bookingId);

  const staleReviews = await read(
    await call(`${prefix(bookingId)}/send`, "POST", {
      ...revision,
      days: revision.days.map((day) =>
        day.eventDayId === friday
          ? { ...day, expectedPendingReviewIds: [reviewId] }
          : day,
      ),
    }),
    409,
  );

  assert.equal(staleReviews.code, "quotation_day_changed");
  assert.equal(staleReviews.resourceId, friday);
  assert.deepEqual(await persistedState(bookingId), before);
  await pool.query(
    "create function quote_test_fail_delivery() returns trigger language plpgsql as $$ begin raise exception 'simulated delivery failure'; end $$; create trigger quote_test_fail_delivery before insert on notifications for each row execute function quote_test_fail_delivery()",
  );

  try {
    assert.equal(
      (await call(`${prefix(bookingId)}/send`, "POST", revision)).status,
      500,
    );
  } finally {
    await pool.query(
      "drop trigger quote_test_fail_delivery on notifications; drop function quote_test_fail_delivery()",
    );
  }

  assert.deepEqual(await persistedState(bookingId), before);
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [reviewId],
      )
    ).rows[0].status,
    "pending",
  );
  const replacement = (
    await read(await call(`${prefix(bookingId)}/send`, "POST", revision), 200)
  ).quotation;
  assert.equal(replacement.previousQuotationId, original.id);
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [reviewId],
      )
    ).rows[0].status,
    "revised",
  );
  const after = await persistedState(bookingId);
  await read(await call(`${prefix(bookingId)}/send`, "POST", revision), 200);
  assert.deepEqual(await persistedState(bookingId), after);
});

test("a peso down payment is capped by the booking total and the exact deadline closes responses", async (t) => {
  const { bookingId, friday, saturday } = await fixture();
  const input = {
    ...(await ready(bookingId, [friday, saturday])),
    expiryDays: 1,
  };
  const path = `${prefix(bookingId)}/send`;
  await read(
    await call(path, "POST", {
      ...input,
      downPayment: { type: "fixed", value: 11000.01 },
    }),
    400,
  );
  const { quotation } = await read(
    await call(path, "POST", {
      ...input,
      downPayment: { type: "fixed", value: 1234.56 },
    }),
    200,
  );
  assert.equal(quotation.downPaymentMinor, 123456);
  const deadline = Date.parse(quotation.sentAt) + 86400000;
  assert.equal(Date.parse(quotation.expiresAt), deadline);
  const { bookingQuotationDto } =
    await import("../src/services/quotations/booking-quotation.js");
  const { respondQuotationService } =
    await import("../src/services/quotations/respond-quotation.js");

  const clock = t.mock.method(Date, "now", () => deadline - 1);

  assert.equal((await bookingQuotationDto(db, quotation.id))?.canRespond, true);
  clock.mock.mockImplementation(() => deadline);
  assert.equal(
    (await bookingQuotationDto(db, quotation.id))?.canRespond,
    false,
  );
  const response = await respondQuotationService(db, quotation.id, customerId, {
    action: "accepted",
    message: null,
  });
  assert.equal(response.status, 409);
  assert.equal(
    (await bookingQuotationDto(db, quotation.id))?.customerResponse,
    null,
  );
});

test("no expiry and no down payment allow a customer to decline the entire booking offer", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const { quotation } = await read(
    await call(
      `${prefix(bookingId)}/send`,
      "POST",
      await ready(bookingId, [friday, saturday]),
    ),
    200,
  );
  assert.equal(quotation.expiresAt, null);
  assert.equal(quotation.downPaymentMinor, null);
  const { quotation: declined } = await read(
    await call(
      `/quotations/${quotation.id}/response`,
      "POST",
      { action: "declined", message: "Plans changed" },
      customerCookie,
    ),
    200,
  );
  assert.equal(declined.customerResponse, "declined");
  assert.equal(declined.days.length, 2);
  assert.equal(declined.canRespond, false);
});

test("customer response is owned, one-time, withdrawable before confirmation and preserved", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const quotation = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  const path = `/quotations/${quotation.id}/response`;
  await read(
    await call(
      path,
      "POST",
      { action: "accepted", message: null },
      otherCookie,
    ),
    404,
  );
  const accepted = (
    await read(
      await call(
        path,
        "POST",
        { action: "accepted", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.equal(accepted.customerResponse, "accepted");
  assert.equal(accepted.canWithdraw, true);
  await read(
    await call(
      path,
      "POST",
      { action: "declined", message: null },
      customerCookie,
    ),
    409,
  );
  const withdrawn = (
    await read(
      await call(
        path,
        "POST",
        { action: "withdraw", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.equal(withdrawn.customerResponse, "accepted");
  assert.ok(withdrawn.withdrawnAt);
  assert.equal(withdrawn.canWithdraw, false);
  await read(
    await call(
      path,
      "POST",
      { action: "withdraw", message: null },
      customerCookie,
    ),
    409,
  );
  const stored = (
    await pool.query(
      "select customer_response, responded_by, withdrawn_at from booking_quotations where id=$1",
      [quotation.id],
    )
  ).rows[0];
  assert.equal(stored.customer_response, "accepted");
  assert.equal(stored.responded_by, customerId);
  assert.ok(stored.withdrawn_at);
});

test("outdated and replaced offers reject customer responses", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const quotation = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  const edit = await fridayEdit(bookingId, friday);
  await read(await edit(), 200);
  await read(
    await call(
      `/quotations/${quotation.id}/response`,
      "POST",
      { action: "accepted", message: null },
      customerCookie,
    ),
    409,
  );

  const oldDay = quotation.days.find((day: any) => day.eventDayId === friday);

  const reviews = await pool.query(
    "select id from event_days_quotation_reviews where quotation_id=$1 and status='pending'",
    [oldDay.id],
  );
  await saveDay(bookingId, friday);
  await saveDay(bookingId, saturday);

  const input = await sendInput(bookingId, [friday, saturday], {
    [friday]: reviews.rows.map((r) => r.id),
  });

  const next = (
    await read(await call(`${prefix(bookingId)}/send`, "POST", input), 200)
  ).quotation;
  assert.equal(next.previousQuotationId, quotation.id);
  await read(
    await call(
      `/quotations/${quotation.id}/response`,
      "POST",
      { action: "accepted", message: null },
      customerCookie,
    ),
    409,
  );
  const changed = (
    await read(
      await call(
        `/quotations/${next.id}/response`,
        "POST",
        { action: "changes_requested", message: "Adjust the menu" },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.equal(changed.customerResponse, "changes_requested");
  assert.equal(changed.responseMessage, "Adjust the menu");
});

test("a newly requested day blocks a stale send until the organizer reviews it", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const stale = await ready(bookingId, [friday, saturday]);
  const path = `/organizer-operations/inquiries/${bookingId}/workflow`;
  const previous = inquiryWorkflowSchema.parse(
    await read(await call(path), 200),
  );
  const updated = inquiryWorkflowSchema.parse(
    await read(
      await call(path, "POST", {
        requestId: randomUUID(),
        expectedRevision: previous.revision,
        expectedBookingRevision: previous.bookingRevision,
        action: {
          kind: "save_day",
          eventDayId: null,
          day: {
            date: "2099-01-03",
            startsAt: "2099-01-03T08:00:00Z",
            endsAt: "2099-01-03T10:00:00Z",
            guestCount: 25,
            venueId: null,
            packageId: null,
            setup: null,
            notes: null,
            services: [{ serviceId, requestedHours: 3 }],
          },
        },
      }),
      200,
    ),
  );

  const added = updated.days.find(({ id }) => id !== friday && id !== saturday);

  assert.ok(added);
  assert.equal(added.status, "requested");

  const send = (input: typeof stale) =>
    call(`${prefix(bookingId)}/send`, "POST", input);

  const before = await persistedState(bookingId);
  const conflict = await read(await send(stale), 409);
  assert.equal(conflict.code, "quotation_days_changed");
  assert.equal(conflict.resourceId, undefined);
  assert.deepEqual(await persistedState(bookingId), before);

  const dayIds = [friday, saturday, added.id];
  const { quotation } = await read(
    await send(await ready(bookingId, dayIds)),
    200,
  );
  assert.deepEqual(
    quotation.days
      .map(({ eventDayId }: { eventDayId: string }) => eventDayId)
      .sort(),
    dayIds.sort(),
  );
});

test("cancelling a quoted event day outdates it, clears stale drafts, and allows a fresh quote", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const { quotation } = await read(
    await call(
      `${prefix(bookingId)}/send`,
      "POST",
      await ready(bookingId, [friday, saturday]),
    ),
    200,
  );
  const stale = await ready(bookingId, [friday, saturday]);
  const staleDraft = draftInput(await prepare(bookingId, friday), false);
  const before = await persistedState(bookingId);

  const draftHeader = before.headers.find(
    (header) => header.status === "draft",
  );

  const sentSectionIds = before.days
    .filter((day) => day.booking_quotation_id === quotation.id)
    .map((day) => day.id);

  const sentItemIds = before.items
    .filter((item) => sentSectionIds.includes(item.quotation_id))
    .map((item) => item.id)
    .sort();

  assert.ok(draftHeader);
  assert.ok(
    before.days.some(
      (day) =>
        day.booking_quotation_id === draftHeader.id &&
        day.event_day_id === friday,
    ),
  );
  const { endEventDayData } =
    await import("../src/data/event-days/end-event-day.js");

  await db
    .transaction()
    .execute((trx) => endEventDayData(trx, friday, "cancelled", null));

  const { bookingQuotationDto } =
    await import("../src/services/quotations/booking-quotation.js");
  const outdated = await bookingQuotationDto(db, quotation.id);
  const after = await persistedState(bookingId);

  assert.equal(outdated?.status, "outdated");
  assert.ok(outdated?.expiredAt);
  const organizerPage = await read(
    await call("/organizer-operations/quotations"),
    200,
  );

  const listed = organizerPage.quotations.find(
    (quote: { id: string }) => quote.id === quotation.id,
  );

  assert.equal(listed?.status, "outdated");
  assert.ok(listed?.expiredAt);
  const organizerDetail = await read(
    await call(`/organizer-operations/quotations/${quotation.id}`),
    200,
  );
  assert.equal(organizerDetail.status, "outdated");
  assert.equal(organizerDetail.days.length, quotation.days.length);
  assert.deepEqual(
    after.days
      .filter((day) => day.booking_quotation_id === quotation.id)
      .map((day) => day.id)
      .sort(),
    sentSectionIds.sort(),
  );
  assert.equal(
    after.days.some(
      (day) =>
        day.booking_quotation_id === draftHeader.id &&
        day.event_day_id === friday,
    ),
    false,
  );
  assert.deepEqual(
    after.items
      .filter((item) => sentSectionIds.includes(item.quotation_id))
      .map((item) => item.id)
      .sort(),
    sentItemIds,
  );
  assert.equal(after.delivery.messages, before.delivery.messages);
  const conflict = await read(
    await call(`${prefix(bookingId)}/send`, "POST", stale),
    409,
  );
  assert.equal(conflict.code, "quotation_days_changed");
  assert.equal(conflict.resourceId, undefined);
  assert.deepEqual(
    await read(
      await call(`${prefix(bookingId)}/draft`, "POST", staleDraft),
      409,
    ),
    { error: "This event day is closed for quotation" },
  );
  assert.deepEqual(await persistedState(bookingId), after);
  await read(
    await call(
      `/quotations/${quotation.id}/response`,
      "POST",
      { action: "accepted", message: null },
      customerCookie,
    ),
    409,
  );

  const fresh = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [saturday]),
      ),
      200,
    )
  ).quotation;
  assert.equal(fresh.status, "sent");
  assert.deepEqual(
    fresh.days.map((day: { eventDayId: string }) => day.eventDayId),
    [saturday],
  );
  const history = await read(
    await call(
      `/booking-requests/${bookingId}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(history.currentOffer.id, fresh.id);
  assert.equal(
    history.quotations.find(
      (quote: { id: string }) => quote.id === quotation.id,
    )?.status,
    "outdated",
  );
});

test("customer cancellation of a requested quoted day outdates the quote", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const { quotation } = await read(
    await call(
      `${prefix(bookingId)}/send`,
      "POST",
      await ready(bookingId, [friday, saturday]),
    ),
    200,
  );
  const booking = (
    await read(
      await call(
        `/booking-requests/${bookingId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;

  await read(
    await call(
      `/booking-requests/${bookingId}/days/${friday}/requested-change`,
      "POST",
      {
        kind: "cancel",
        proposedDate: null,
        expectedUpdatedAt: booking.updatedAt,
      },
      customerCookie,
    ),
    200,
  );

  const { bookingQuotationDto } =
    await import("../src/services/quotations/booking-quotation.js");
  const outdated = await bookingQuotationDto(db, quotation.id);

  assert.equal(outdated?.status, "outdated");
  assert.ok(outdated?.expiredAt);
});

test("customer reschedule of a requested quoted day keeps the review gate", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const { quotation } = await read(
    await call(
      `${prefix(bookingId)}/send`,
      "POST",
      await ready(bookingId, [friday, saturday]),
    ),
    200,
  );
  const booking = (
    await read(
      await call(
        `/booking-requests/${bookingId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    )
  ).bookingRequest;

  await read(
    await call(
      `/booking-requests/${bookingId}/days/${friday}/requested-change`,
      "POST",
      {
        kind: "reschedule",
        proposedDate: "2099-01-03",
        expectedUpdatedAt: booking.updatedAt,
      },
      customerCookie,
    ),
    200,
  );

  const { bookingQuotationDto } =
    await import("../src/services/quotations/booking-quotation.js");
  const current = await bookingQuotationDto(db, quotation.id);

  assert.equal(current?.status, "outdated");
  assert.ok(current?.expiredAt);
  assert.equal(current?.canRespond, false);
  await read(
    await call(
      `/quotations/${quotation.id}/response`,
      "POST",
      { action: "accepted", message: null },
      customerCookie,
    ),
    409,
  );
});

for (const status of ["moved", "postponed"] as const) {
  test(`marking a quoted event day ${status} outdates the booking offer`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    const { quotation } = await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    );
    await pool.query(
      "update event_days set status='scheduled', starts_at='2099-01-01T10:00:00+08:00', ends_at='2099-01-01T18:00:00+08:00' where id=$1",
      [friday],
    );

    if (status === "moved")
      await pool.query(
        "update event_days set status='scheduled', starts_at='2099-01-02T10:00:00+08:00', ends_at='2099-01-02T18:00:00+08:00' where id=$1",
        [saturday],
      );

    const { endEventDayData } =
      await import("../src/data/event-days/end-event-day.js");

    await db
      .transaction()
      .execute((trx) =>
        endEventDayData(
          trx,
          friday,
          status,
          status === "moved" ? saturday : null,
        ),
      );

    const { bookingQuotationDto } =
      await import("../src/services/quotations/booking-quotation.js");
    const outdated = await bookingQuotationDto(db, quotation.id);

    assert.equal(outdated?.status, "outdated");
    assert.ok(outdated?.expiredAt);
  });
}

test("revised lines require a reason and allow named fees and discounts", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const original = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  const fridayInput = draftInput(await prepare(bookingId, friday));

  const extra = (
    type: "fee" | "discount",
    name: string,
    amount: number,
    order: number,
  ) => ({
    id: randomUUID(),
    type,
    name,
    description: null,
    packageId: null,
    venueId: null,
    serviceId: null,
    fixedPriceMinor: amount,
    totalHours: null,
    sortOrder: order,
  });

  const input = {
    ...fridayInput,
    items: [
      ...fridayInput.items,
      extra("fee", "Delivery", 10000, 1),
      extra("discount", "Courtesy", 5000, 2),
    ],
  };
  const saved = (
    await read(await call(`${prefix(bookingId)}/draft`, "POST", input), 200)
  ).draft;
  await saveDay(bookingId, saturday);
  const withoutReason = await sendInput(bookingId, [friday, saturday]);
  const before = await persistedState(bookingId);
  await read(
    await call(`${prefix(bookingId)}/send`, "POST", withoutReason),
    400,
  );
  assert.deepEqual(await persistedState(bookingId), before);
  await read(
    await call(`${prefix(bookingId)}/draft`, "POST", {
      ...input,
      expectedDraftRevision: saved.revision,
      items: saved.items,
      revisionReason: "Delivery and courtesy discount",
    }),
    200,
  );
  const next = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await sendInput(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  assert.equal(next.previousQuotationId, original.id);
  assert.equal(next.totalAmountMinor, 1105000);
});

test("draft adjustments retain issued origins and distinct submitted IDs", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const path = `${prefix(bookingId)}/draft`;
  const first = draftInput(await prepare(bookingId, friday));
  await read(
    await call(path, "POST", {
      ...first,
      items: [
        ...first.items,
        {
          id: randomUUID(),
          type: "fee",
          name: "Delivery",
          description: null,
          packageId: null,
          venueId: null,
          serviceId: null,
          fixedPriceMinor: 10000,
          totalHours: null,
          sortOrder: first.items.length,
        },
      ],
    }),
    200,
  );
  await saveDay(bookingId, saturday);
  const { quotation } = await read(
    await call(
      `${prefix(bookingId)}/send`,
      "POST",
      await sendInput(bookingId, [friday, saturday]),
    ),
    200,
  );

  const issuedDay = quotation.days.find(
    (day: { eventDayId: string }) => day.eventDayId === friday,
  );

  assert.equal(Object.hasOwn(issuedDay, "adjustmentInputIds"), false);

  const issued = issuedDay.items.find(
    (item: QuotationItem) => item.type === "fee",
  ) as QuotationItem;

  const { amountMinor: _, ...inherited } = issued;

  const next = draftInput(await prepare(bookingId, friday));
  const inheritedOrder = next.items.length;
  const newFeeId = randomUUID();
  const { draft } = await read(
    await call(path, "POST", {
      ...next,
      items: [
        ...next.items,
        { ...inherited, sortOrder: inheritedOrder },
        {
          ...inherited,
          id: newFeeId,
          sortOrder: inheritedOrder + 1,
        },
      ],
    }),
    200,
  );

  const carried = draft.items.find(
    (item: QuotationItem) => item.sortOrder === inheritedOrder,
  );

  const added = draft.items.find(
    (item: QuotationItem) => item.sortOrder === inheritedOrder + 1,
  );

  const expectedOrigins = { [carried.id]: issued.id };
  const expectedInputIds = { [carried.id]: issued.id, [added.id]: newFeeId };
  assert.notEqual(carried.id, issued.id);
  assert.notEqual(added.id, newFeeId);
  assert.notEqual(carried.id, added.id);
  assert.deepEqual(draft.adjustmentOrigins, expectedOrigins);
  assert.deepEqual(draft.adjustmentInputIds, expectedInputIds);

  const latest = await prepare(bookingId, friday);
  assert.deepEqual(latest.draft?.adjustmentOrigins, expectedOrigins);
  assert.deepEqual(latest.draft?.adjustmentInputIds, expectedInputIds);
  const edit = draftInput(latest);

  const { draft: saved } = await read(
    await call(path, "POST", {
      ...edit,
      items: edit.items.map((item) =>
        item.id === added.id
          ? { ...item, fixedPriceMinor: 15000, unitPriceMinor: 15000 }
          : item,
      ),
    }),
    200,
  );

  assert.deepEqual(saved.adjustmentOrigins, expectedOrigins);
  assert.deepEqual(saved.adjustmentInputIds, expectedInputIds);
  const updated = (await prepare(bookingId, friday)).draft;
  assert.deepEqual(updated?.adjustmentInputIds, expectedInputIds);
  assert.equal(
    updated?.items.find(({ id }) => id === added.id)?.fixedPriceMinor,
    15000,
  );

  const other = draftInput(await prepare(bookingId, saturday));
  const { draft: otherDraft } = await read(
    await call(path, "POST", {
      ...other,
      items: [
        ...other.items,
        { ...inherited, sortOrder: other.items.length },
      ],
    }),
    200,
  );
  assert.equal(otherDraft.adjustmentOrigins, undefined);
});

test("AC-14 sent quotation remains immutable after package terms change; structured pricing invalidates drafts", async () => {
  const includedServiceId = randomUUID();
  const dualServiceId = randomUUID();
  const shortServiceId = randomUUID();
  const packageId = randomUUID();

  await insertServiceFixture(db, {
    id: includedServiceId,
    organizer_id: testOrganizerId,
    slug: `inc-${includedServiceId}`,
    name: "Included service",
    description: "Music",
    pricing_mode: "base_excess",
    base_price_minor: 100000,
    included_pax: 50,
    included_minutes: 240,
    extra_pax_rate_minor: 5000,
    extra_hour_rate_minor: 20000,
  });
  await insertServiceFixture(db, {
    id: dualServiceId,
    organizer_id: testOrganizerId,
    slug: `dual-${dualServiceId}`,
    name: "Dual service",
    description: "Coordination",
    pricing_mode: "base_excess",
    base_price_minor: 50000,
    included_pax: 100,
    included_minutes: 120,
    extra_pax_rate_minor: 1000,
    extra_hour_rate_minor: 20000,
  });
  await insertServiceFixture(db, {
    id: shortServiceId,
    organizer_id: testOrganizerId,
    slug: `short-${shortServiceId}`,
    name: "Short service",
    description: "Setup",
    pricing_mode: "base_excess",
    base_price_minor: 30000,
    included_pax: 50,
    included_minutes: 120,
    extra_pax_rate_minor: 2000,
    extra_hour_rate_minor: 15000,
  });
  await insertPackageFixture(db, {
    id: packageId,
    organizer_id: testOrganizerId,
    name: "Bundle",
    slug: `bundle-${packageId.slice(0, 8)}`,
    max_guests: 100,
    price: 2000,
    contents: JSON.stringify({
      inclusions: [],
      exclusions: [],
    }),
  });

  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: packageId,
    service_id: includedServiceId,
    included_pax: 50,
    included_minutes: 240,
    allow_extra_guests: true,
    allow_extra_hours: true,
  });

  const bookingId = randomUUID();
  const dayId = randomUUID();
  await pool.query(
    "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1,$2,$3,'Wedding','Asia/Manila','Customer','09123456789',now())",
    [bookingId, testOrganizerId, customerId],
  );
  await pool.query(
    "insert into event_days (id, booking_request_id, event_date, guest_count) values ($1,$2,'2099-02-01',50)",
    [dayId, bookingId],
  );
  await pool.query(
    "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
    [testOrganizerId, bookingId, customerId],
  );
  await insertDayPackageFixture(db, {
    event_day_id: dayId,
    package_id: packageId,
    added_by: "customer",
  });
  await Promise.all([
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: includedServiceId,
      requested_hours: 1,
      requested_pax: 10,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: dualServiceId,
      requested_hours: 2.25,
      requested_pax: 110,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: shortServiceId,
      requested_hours: 1,
      requested_pax: 40,
      added_by: "customer",
    }),
  ]);

  const first = await prepare(bookingId, dayId);

  const amountsFor = (id: string) =>
    first.items
      .filter(({ item }) => item.serviceId === id)
      .map(({ amountMinor }) => amountMinor);

  // The package contents inclusion suppresses the extra service line.
  assert.equal(first.items.length, 5);
  assert.deepEqual(amountsFor(includedServiceId), []);
  assert.deepEqual(amountsFor(dualServiceId), [50000, 10000, 20000]);
  assert.deepEqual(amountsFor(shortServiceId), [30000]);
  assert.equal(
    first.items.find((entry) => entry.item.type === "package")?.amountMinor,
    200000,
  );
  assert.deepEqual(first.blockers, []);

  // Draft persists the breakdown inside day_snapshot.
  await saveDay(bookingId, dayId);
  const snapshot = (
    await pool.query(
      "select q.day_snapshot from event_days_quotations q join booking_quotations h on h.id=q.booking_quotation_id where h.booking_request_id=$1",
      [bookingId],
    )
  ).rows[0].day_snapshot;
  const parsed = typeof snapshot === "string" ? JSON.parse(snapshot) : snapshot;
  assert.equal(parsed.servicePricing[`service:${dualServiceId}`].extraPax, 10);
  assert.equal(parsed.servicePricing[`service:${dualServiceId}`].extraHours, 1);
  assert.equal(
    parsed.servicePricing[`service:${dualServiceId}`].amountMinor,
    80000,
  );

  // Updating catalog versions leaves the existing day and its saved draft pinned.
  const beforeContents = await prepare(bookingId, dayId);
  await revisePackageFixture(db, packageId, {}, (terms) =>
    terms.filter(({ service_id }) => service_id !== includedServiceId),
  );
  const afterContents = await prepare(bookingId, dayId);
  assert.equal(
    afterContents.expectedPricingRevision,
    beforeContents.expectedPricingRevision,
  );
  assert.equal(afterContents.items.length, 5);

  await reviseServiceFixture(db, dualServiceId, { extra_pax_rate_minor: 2000 });
  assert.equal(
    (await prepare(bookingId, dayId)).expectedPricingRevision,
    beforeContents.expectedPricingRevision,
  );

  // Editing requested_pax invalidates scopeRevision.
  const beforeScope = await prepare(bookingId, dayId);
  await pool.query(
    "update event_days_services set requested_pax=111 where event_day_id=$1 and service_id=$2",
    [dayId, dualServiceId],
  );
  const afterScope = await prepare(bookingId, dayId);
  assert.notEqual(
    afterScope.expectedScopeRevision,
    beforeScope.expectedScopeRevision,
  );
  await pool.query(
    "update event_days_services set requested_pax=110 where event_day_id=$1 and service_id=$2",
    [dayId, dualServiceId],
  );

  // Send the reviewed day and prove the snapshot stays immutable.
  const sent = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [dayId]),
      ),
      200,
    )
  ).quotation;
  assert.equal(sent.totalAmountMinor, 310000);

  const history = await read(
    await call(
      `/booking-requests/${bookingId}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(history.quotations[0].totalAmountMinor, 310000);

  await reviseServiceFixture(db, dualServiceId, {
    base_price_minor: 99000,
    updated_at: new Date(),
  });
  // AC-14: sent quote stays fixed when package service terms change.
  await revisePackageFixture(db, packageId, {}, (terms) =>
    terms.map((term) => ({
      ...term,
      included_pax: 30,
      extra_pax_rate_minor: "9000",
    })),
  );
  const afterEdit = await read(
    await call(
      `/booking-requests/${bookingId}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(afterEdit.quotations[0].totalAmountMinor, 310000);
  assert.equal(afterEdit.currentOffer.canRespond, true);
});

test("rate pricing errors block quotation drafts while large requests are priced", async () => {
  const rateServiceId = randomUUID();
  const extraPaxServiceId = randomUUID();
  const extraTimeServiceId = randomUUID();

  await insertServiceFixture(db, {
    id: rateServiceId,
    organizer_id: testOrganizerId,
    slug: `rate-${rateServiceId}`,
    name: "Rate service",
    description: "Metered",
    pricing_mode: "rate",
    base_price_minor: 0,
  });
  await insertServiceFixture(db, {
    id: extraPaxServiceId,
    organizer_id: testOrganizerId,
    slug: `extrax-${extraPaxServiceId}`,
    name: "Extra pax",
    description: "Crew",
    pricing_mode: "base_excess",
    base_price_minor: 10000,
    included_pax: 50,
    extra_pax_rate_minor: 500,
  });
  await insertServiceFixture(db, {
    id: extraTimeServiceId,
    organizer_id: testOrganizerId,
    slug: `extram-${extraTimeServiceId}`,
    name: "Extra time",
    description: "Rental",
    pricing_mode: "base_excess",
    base_price_minor: 10000,
    included_minutes: 60,
    extra_hour_rate_minor: 10000,
  });

  const bookingId = randomUUID();
  const dayId = randomUUID();
  await pool.query(
    "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1,$2,$3,'Wedding','Asia/Manila','Customer','09123456789',now())",
    [bookingId, testOrganizerId, customerId],
  );
  await pool.query(
    "insert into event_days (id, booking_request_id, event_date, guest_count) values ($1,$2,'2099-02-02',200)",
    [dayId, bookingId],
  );
  await pool.query(
    "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
    [testOrganizerId, bookingId, customerId],
  );
  await Promise.all([
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: extraPaxServiceId,
      requested_hours: 2,
      requested_pax: 160,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: extraTimeServiceId,
      requested_hours: 2,
      requested_pax: 50,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: dayId,
      service_id: rateServiceId,
      requested_hours: 1,
      requested_pax: 50,
      added_by: "customer",
    }),
  ]);

  const preparation = await prepare(bookingId, dayId);

  const blockers = preparation.items.flatMap((entry) => entry.blockers);

  assert.ok(
    blockers.some((text) => text.includes("missing a rate unit")),
    JSON.stringify(blockers),
  );
  assert.ok(
    preparation.blockingMessages?.some((text) =>
      text.includes("missing a rate unit"),
    ),
  );
  assert.ok(
    !blockers.some((text) => text.includes("maximum")),
    JSON.stringify(blockers),
  );

  const extra = (serviceId: string, part: string) =>
    preparation.items.find(
      ({ item }) => item.serviceId === serviceId && item.part === part,
    )?.amountMinor;

  // 110 extra guests x 500, and one extra hour.
  assert.equal(extra(extraPaxServiceId, "guests"), 55000);
  assert.equal(extra(extraTimeServiceId, "hours"), 10000);

  const response = await call(`${prefix(bookingId)}/draft`, "POST", {
    ...draftInput(preparation),
    reviewed: true,
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.ok(
    typeof body.error === "string" && body.error.length > 0,
    JSON.stringify(body),
  );
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as count from booking_quotations where booking_request_id=$1",
        [bookingId],
      )
    ).rows[0].count,
    0,
  );
});

test("concurrent day edit and revision never lose a pending review", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const original = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    )
  ).quotation;
  const revision = await ready(bookingId, [friday, saturday]);
  const edit = await fridayEdit(bookingId, friday);
  const [edited, sent] = await Promise.all([
    edit(),
    call(`${prefix(bookingId)}/send`, "POST", revision),
  ]);
  await read(edited, 200);
  assert.ok([200, 409].includes(sent.status));
  const current = sent.ok ? (await sent.json()).quotation : original;

  const currentDay = current.days.find((day: any) => day.eventDayId === friday);

  const reviews = await pool.query(
    "select change_type, status from event_days_quotation_reviews where quotation_id=$1",
    [currentDay.id],
  );
  assert.deepEqual(reviews.rows, [{ change_type: "setup", status: "pending" }]);
});

test("rate services price per pax without a minimum and per hour half-up", async () => {
  const perPax = randomUUID();
  const perHour = randomUUID();
  const manyPax = randomUUID();
  const longHour = randomUUID();

  for (const [id, unit, rate] of [
    [perPax, "pax", 15000],
    [perHour, "hour", 10001],
    [manyPax, "pax", 100],
    [longHour, "hour", 100],
  ] as const)
    await insertServiceFixture(db, {
      id: id,
      organizer_id: testOrganizerId,
      slug: `rate-${unit}-${id}`,
      name: `rate-${unit}-${id}`,
      description: "Rate",
      pricing_mode: "rate",
      base_price_minor: rate,
      rate_unit: unit,
    });

  async function book(rows: [string, number, number][]) {
    const bookingId = randomUUID();
    const dayId = randomUUID();
    await pool.query(
      "insert into booking_requests (id, organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at) values ($1,$2,$3,'Wedding','Asia/Manila','Customer','09123456789',now())",
      [bookingId, testOrganizerId, customerId],
    );
    await pool.query(
      "insert into event_days (id, booking_request_id, event_date, guest_count) values ($1,$2,'2099-03-01',50)",
      [dayId, bookingId],
    );
    await pool.query(
      "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
      [testOrganizerId, bookingId, customerId],
    );

    for (const [serviceId, hours, pax] of rows)
      await insertDayServiceFixture(db, {
        event_day_id: dayId,
        service_id: serviceId,
        requested_hours: hours,
        requested_pax: pax,
        added_by: "customer",
      });

    return { bookingId, dayId };
  }

  const valid = await book([
    [perPax, 1, 50],
    [perHour, 1.5, 50],
  ]);
  const preparation = await prepare(valid.bookingId, valid.dayId);

  const amounts = new Map(
    preparation.items.map((entry) => [entry.item.serviceId, entry.amountMinor]),
  );

  assert.deepEqual(preparation.blockers, []);
  // 50 pax x 15000, and 10001 x 90 / 60 = 15001.5 rounded up.
  assert.equal(amounts.get(perPax), 750_000);
  assert.equal(amounts.get(perHour), 15002);

  const draft = await saveDay(valid.bookingId, valid.dayId);

  const fractional = draft.items.find((item) => item.serviceId === perHour);

  assert.equal(fractional?.quantity, 1.5);
  assert.equal(fractional?.unitPriceMinor, 10001);
  assert.equal(fractional?.fixedPriceMinor, 15002);

  const nonTerminating = await book([[perHour, 1.6667, 50]]);
  const precise = (
    await saveDay(nonTerminating.bookingId, nonTerminating.dayId)
  ).items[0];
  assert.equal(precise.quantity, 1.6667);
  assert.equal(precise.fixedPriceMinor, 16668);
  const snapshot = (
    await pool.query(
      "select q.day_snapshot from event_days_quotations q join booking_quotations h on h.id=q.booking_quotation_id where h.booking_request_id=$1",
      [valid.bookingId],
    )
  ).rows[0].day_snapshot;
  const parsed = typeof snapshot === "string" ? JSON.parse(snapshot) : snapshot;
  assert.equal(parsed.servicePricing[`service:${perPax}`].billedPax, 50);
  assert.equal(parsed.servicePricing[`service:${perHour}`].rateUnit, "hour");

  const large = await book([
    [manyPax, 1, 4100],
    [longHour, 30, 10],
  ]);
  const priced = await prepare(large.bookingId, large.dayId);

  assert.deepEqual(priced.blockers, []);
  assert.deepEqual(
    new Map(
      priced.items.map((entry) => [entry.item.serviceId, entry.amountMinor]),
    ),
    new Map([
      [manyPax, 410_000],
      [longHour, 3000],
    ]),
  );
});

test("ticket 212 prepares independent day extras from the shared estimate and freezes edited lines", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const sunday = randomUUID();
  const packageId = randomUUID();
  const boothId = randomUUID();
  const hallId = randomUUID();
  const roofId = randomUUID();
  const hourId = "legacy-hour";
  const addons = [
    { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65_000 },
    { id: hourId, label: "Extra hour", unit: "hour", priceMinor: 300_000 },
  ] as const;
  const choices = [{ addonId: hourId, quantity: 2 }];
  await Promise.all([
    insertVenueFixture(db, {
      id: hallId,
      organizer_id: testOrganizerId,
      slug: hallId,
      name: "Hall",
      fixed_price_pesos: 30000,
      overtime_rate_minor: 100000,
    }),
    insertVenueFixture(db, {
      id: roofId,
      organizer_id: testOrganizerId,
      slug: roofId,
      name: "Rooftop",
      published_at: new Date(),
      fixed_price_pesos: 40000,
      overtime_rate_minor: 200000,
    }),
  ]);
  await insertServiceFixture(db, {
    id: boothId,
    organizer_id: testOrganizerId,
    slug: boothId,
    name: "Photo booth",
    description: "Photographs",
    pricing_mode: "base_excess",
    base_price_minor: 1500000,
    included_pax: 50,
    extra_pax_rate_minor: 10000,
  });
  await insertPackageFixture(db, {
    id: packageId,
    organizer_id: testOrganizerId,
    name: "Garden package",
    slug: packageId,
    max_guests: 50,
    price: 148000,
    venue_id: hallId,
    addons: JSON.stringify(addons),
    contents: JSON.stringify({
      inclusions: [],
      exclusions: [],
    }),
  });
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: packageId,
    service_id: boothId,
    included_pax: 50,
    allow_extra_guests: true,
  });
  await pool.query(
    "insert into event_days (id,booking_request_id,event_date,guest_count) values ($1,$2,'2099-01-03',65)",
    [sunday, bookingId],
  );

  const dayIds = [friday, saturday, sunday];
  await pool.query(
    "update event_days set guest_count=65 where id=any($1::uuid[])",
    [dayIds],
  );
  await pool.query(
    "delete from event_days_services where event_day_id=any($1::uuid[])",
    [dayIds],
  );

  for (const day of dayIds) {
    await insertDayPackageFixture(db, {
      event_day_id: day,
      package_id: packageId,
      added_by: "customer",
      addon_quantities: JSON.stringify(choices),
    });
    await insertDayServiceFixture(db, {
      event_day_id: day,
      service_id: boothId,
      requested_pax: day === friday ? 60 : 50,
      added_by: "customer",
    });
    await insertDayVenueFixture(db, {
      event_day_id: day,
      venue_id: day === friday ? hallId : roofId,
      added_by: "customer",
      excess_minutes: day === sunday ? 90 : 120,
    });
  }

  const prepared = await Promise.all(
    dayIds.map((day) => prepare(bookingId, day)),
  );

  const total = (basis: QuotationPreparation) =>
    basis.items.reduce((sum, { amountMinor }) => sum + (amountMinor ?? 0), 0);

  assert.deepEqual(prepared.map(total), [16_475_000, 20_775_000, 20_775_000]); // AC-01, 02
  assert.ok(!prepared[0].items.some(({ item }) => item.type === "venue")); // AC-04
  assert.ok(!prepared[1].items.some(({ item }) => item.type === "service")); // AC-05
  assert.equal(
    prepared[2].items.find(({ item }) => item.part === "overtime")?.item
      .quantity,
    2,
  ); // AC-03

  const comparable = (item: {
    part?: string | null;
    quantity?: number;
    unitPriceMinor?: number | null;
    fixedPriceMinor: number | null;
  }) => [item.part, item.quantity, item.unitPriceMinor, item.fixedPriceMinor];

  for (const [index, basis] of prepared.entries()) {
    const estimate = priceBookingDay({
      guestCount: 65,
      package: {
        id: packageId,
        name: "Garden package",
        priceMinor: 14_800_000,
        includedGuests: 50,
        durationMinutes: null,
        addons,
        venueId: hallId,
        includedServiceIds: [boothId],
      },
      packageAddons: choices,
      venue: {
        id: index ? roofId : hallId,
        name: "Venue",
        priceMinor: 4_000_000,
        overtimeRateMinor: 200_000,
        excessMinutes: index === 2 ? 90 : 120,
      },
      services: [
        {
          id: boothId,
          name: "Photo booth",
          pricingMode: "base_excess",
          basePriceMinor: 1_500_000,
          includedPax: 50,
          includedMinutes: null,
          extraPaxRateMinor: 10_000,
          extraHourRateMinor: null,
          packageTerms: {
            includedPax: 50,
            includedMinutes: null,
            allowExtraGuests: true,
            allowExtraHours: false,
            extraPaxRateMinor: 10000,
            extraHourRateMinor: null,
          },
          requestedPax: index ? 50 : 60,
        },
      ],
    });
    assert.equal(total(basis), estimate.totalMinor);
    assert.deepEqual(
      basis.items.map(({ item }) => comparable(item)),
      estimate.lines
        .filter(({ included }) => !included)
        .map((line) => [
          line.part,
          line.quantity,
          line.unitRateMinor,
          line.amountMinor,
        ]),
    ); // AC-06
  }

  const second = draftInput(prepared[1]);

  const extra = second.items.find(({ part }) => part === "hours");

  assert.ok(extra?.addonId);
  assert.equal(
    extra.addonId,
    prepared[0].items.find(({ item }) => item.part === "hours")?.item.addonId,
  );

  await read(
    await call(`${prefix(bookingId)}/draft`, "POST", {
      ...second,
      items: second.items.map((item) =>
        item === extra ? { ...item, fixedPriceMinor: 1 } : item,
      ),
    }),
    400,
  );
  await read(
    await call(`${prefix(bookingId)}/draft`, "POST", {
      ...second,
      items: [
        ...second.items,
        { ...extra, id: randomUUID(), addonId: randomUUID() },
      ],
    }),
    400,
  );
  await read(
    await call(`${prefix(bookingId)}/draft`, "POST", {
      ...second,
      items: [...second.items, { ...extra, id: randomUUID() }],
    }),
    400,
  );

  await revisePackageFixture(db, packageId, {
    addons: JSON.stringify(
      addons.map((addon) => ({ ...addon, priceMinor: addon.priceMinor + 1 })),
    ),
  });
  await reviseVenueFixture(db, roofId, { overtime_rate_minor: null });
  const pinned = await prepare(bookingId, saturday);
  assert.equal(pinned.expectedPricingRevision, second.expectedPricingRevision);
  assert.ok(pinned.items.some(({ item }) => item.part === "overtime"));

  await repinQuoteDaySelection(bookingId, saturday, "venue", roofId);
  const unpriced = await prepare(bookingId, saturday);
  assert.equal(unpriced.unpricedVenueExcessMinutes, 120);
  assert.ok(!unpriced.items.some(({ item }) => item.part === "overtime"));
  assert.notEqual(
    unpriced.expectedPricingRevision,
    second.expectedPricingRevision,
  );
  await read(await call(`${prefix(bookingId)}/draft`, "POST", second), 409);
  await reviseVenueFixture(db, roofId, { overtime_rate_minor: 200000 });
  await repinQuoteDaySelection(bookingId, saturday, "venue", roofId);
  await pool.query(
    "update event_days_venue set excess_minutes=119 where event_day_id=$1",
    [saturday],
  );
  assert.notEqual(
    (await prepare(bookingId, saturday)).expectedScopeRevision,
    second.expectedScopeRevision,
  );
  await pool.query(
    "update event_days_package set addon_quantities=$2 where event_day_id=$1",
    [saturday, JSON.stringify([{ addonId: hourId, quantity: 3 }])],
  );
  const changedAddons = await prepare(bookingId, saturday);
  await pool.query(
    "update event_days_package set addon_quantities=$2 where event_day_id=$1",
    [saturday, JSON.stringify(choices)],
  );
  assert.notEqual(
    changedAddons.expectedScopeRevision,
    (await prepare(bookingId, saturday)).expectedScopeRevision,
  );

  await saveDay(bookingId, friday);
  await saveDay(bookingId, sunday);
  const fresh = draftInput(await prepare(bookingId, saturday));

  const adjusted = fresh.items
    .filter(({ part }) => part !== "hours")
    .map((item) =>
      item.part === "overtime"
        ? {
            ...item,
            quantity: 3,
            unitPriceMinor: 150_000,
            fixedPriceMinor: 450_000,
          }
        : item,
    );

  await read(
    await call(`${prefix(bookingId)}/draft`, "POST", {
      ...fresh,
      items: adjusted,
    }),
    200,
  );

  await assert.rejects(
    pool.query(
      `update event_days_quotations_items i set quantity=2.5
       from event_days_quotations q where q.id=i.quotation_id
       and q.event_day_id=$1 and i.part='overtime'`,
      [saturday],
    ),
    /quotation_item_extra_amount_check/,
  );

  const sent = (
    await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await sendInput(bookingId, dayIds),
      ),
      200,
    )
  ).quotation;
  assert.deepEqual(
    sent.days.map((day: { totalAmountMinor: number }) => day.totalAmountMinor),
    [16_475_000, 20_225_000, 20_775_000],
  ); // AC-07
  assert.deepEqual(
    sent.days[1].items.map(comparable),
    adjusted.map(comparable),
  );

  await revisePackageFixture(db, packageId, {
    addons: JSON.stringify(
      addons.map((addon) => ({ ...addon, priceMinor: 1 })),
    ),
  });
  await reviseVenueFixture(db, roofId, { overtime_rate_minor: 1 });
  await reviseServiceFixture(db, boothId, { extra_pax_rate_minor: 1 });
  const customer = (
    await read(
      await call(`/quotations/${sent.id}`, "GET", undefined, customerCookie),
      200,
    )
  ).quotation;
  const organizer = await read(
    await call(`/organizer-operations/quotations/${sent.id}`),
    200,
  );
  assert.deepEqual(customer.days, sent.days); // AC-08
  assert.deepEqual(organizer.days, customer.days); // AC-09
  assert.equal(customer.totalAmountMinor, sent.totalAmountMinor);
  assert.equal(organizer.amountMinor, customer.totalAmountMinor);
});

test("a missing extra rate explains how to save the draft", async () => {
  const { bookingId, friday } = await fixture();
  const pkg = randomUUID();
  await insertPackageFixture(db, {
    id: pkg,
    organizer_id: testOrganizerId,
    name: "Missing guest rate",
    slug: pkg,
    max_guests: 50,
    price: 148000,
  });
  await pool.query("update event_days set guest_count=65 where id=$1", [
    friday,
  ]);
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: pkg,
    added_by: "customer",
  });

  const preparation = await prepare(bookingId, friday);
  assert.ok(
    preparation.blockers.includes("Set a fixed price for Additional guests"),
  );
  assert.deepEqual(preparation.blockingMessages, []);
  const input = draftInput(preparation);
  const path = `${prefix(bookingId)}/draft`;
  const missing = await read(await call(path, "POST", input), 400);
  assert.equal(
    missing.error,
    "Set a rate for Additional guests, or remove it.",
  );

  const priced = input.items.map((item) =>
    item.part === "guests"
      ? { ...item, unitPriceMinor: 65000, fixedPriceMinor: 975000 }
      : item,
  );

  const invalid = priced.map((item) =>
    item.part === "guests" ? { ...item, fixedPriceMinor: 1 } : item,
  );

  const mismatch = await read(
    await call(path, "POST", { ...input, items: invalid }),
    400,
  );
  assert.equal(
    mismatch.error,
    "Extra amounts must equal a whole quantity times the unit price",
  );

  const { draft } = await read(
    await call(path, "POST", { ...input, items: priced }),
    200,
  );
  assert.equal(
    draft.items.find(({ part }: { part: string }) => part === "guests")
      ?.fixedPriceMinor,
    975000,
  );
  await read(
    await call(path, "POST", {
      ...input,
      expectedDraftRevision: draft.revision,
      items: draft.items.filter(
        ({ part }: { part: string }) => part !== "guests",
      ),
    }),
    200,
  );
});

test("issue 213 AC-01, AC-04, AC-07 and AC-15: package service extras use resolved terms", async () => {
  const { bookingId, friday } = await fixture();
  const packageId = randomUUID();
  const boothId = randomUUID();
  const cateringId = randomUUID();
  await insertPackageFixture(db, {
    id: packageId,
    organizer_id: testOrganizerId,
    name: "Example package",
    slug: packageId,
    max_guests: 50,
    price: 148000,
    addons: JSON.stringify([
      { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65000 },
    ]),
    contents: JSON.stringify({ inclusions: [], exclusions: [] }),
  });
  await Promise.all([
    insertServiceFixture(db, {
      id: boothId,
      organizer_id: testOrganizerId,
      slug: boothId,
      name: "Example photo booth 213",
      description: "Booth",
      pricing_mode: "base_excess",
      base_price_minor: 400000,
      included_pax: 30,
      included_minutes: 120,
      extra_pax_rate_minor: 5000,
      extra_hour_rate_minor: 150000,
    }),
    insertServiceFixture(db, {
      id: cateringId,
      organizer_id: testOrganizerId,
      slug: cateringId,
      name: "Catering",
      description: "Food",
      pricing_mode: "base_excess",
      base_price_minor: 2500000,
      included_pax: 50,
      included_minutes: null,
      extra_pax_rate_minor: 50000,
      extra_hour_rate_minor: null,
    }),
  ]);
  await Promise.all([
    insertPackageServiceFixture(db, {
      organizer_id: testOrganizerId,
      package_id: packageId,
      service_id: boothId,
      included_pax: 50,
      included_minutes: 180,
      allow_extra_guests: true,
      allow_extra_hours: true,
      extra_hour_rate_minor: 120000,
      sort_order: 0,
    }),
    insertPackageServiceFixture(db, {
      organizer_id: testOrganizerId,
      package_id: packageId,
      service_id: cateringId,
      included_pax: 50,
      included_minutes: null,
      allow_extra_guests: true,
      allow_extra_hours: false,
      extra_hour_rate_minor: null,
      sort_order: 1,
    }),
  ]);
  await pool.query("update event_days set guest_count=65 where id=$1", [
    friday,
  ]);
  await pool.query("delete from event_days_services where event_day_id=$1", [
    friday,
  ]);
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: packageId,
    added_by: "customer",
    addon_quantities: "[]",
  });
  await Promise.all([
    insertDayServiceFixture(db, {
      event_day_id: friday,
      service_id: boothId,
      requested_pax: 60,
      requested_hours: 4,
      added_by: "customer",
    }),
    insertDayServiceFixture(db, {
      event_day_id: friday,
      service_id: cateringId,
      requested_pax: 50,
      requested_hours: null,
      added_by: "customer",
    }),
  ]);

  const total = async () =>
    (await prepare(bookingId, friday)).items.reduce(
      (sum, { amountMinor }) => sum + (amountMinor ?? 0),
      0,
    );

  const estimate = priceBookingDay({
    guestCount: 65,
    package: {
      id: packageId,
      name: "Example package",
      priceMinor: 14_800_000,
      includedGuests: 50,
      durationMinutes: null,
      venueId: null,
      includedServiceIds: [boothId, cateringId],
      addons: [
        {
          id: "guest",
          label: "Extra guest",
          unit: "guest",
          priceMinor: 65_000,
        },
      ],
    },
    packageAddons: [],
    venue: null,
    services: [
      {
        id: boothId,
        name: "Photo booth",
        pricingMode: "base_excess",
        basePriceMinor: 400_000,
        includedPax: 30,
        includedMinutes: 120,
        extraPaxRateMinor: 5_000,
        extraHourRateMinor: 150_000,
        requestedPax: 60,
        requestedHours: 4,
        packageTerms: {
          includedPax: 50,
          includedMinutes: 180,
          allowExtraGuests: true,
          allowExtraHours: true,
          extraPaxRateMinor: 5_000,
          extraHourRateMinor: 120_000,
        },
      },
      {
        id: cateringId,
        name: "Catering",
        pricingMode: "base_excess",
        basePriceMinor: 2_500_000,
        includedPax: 50,
        includedMinutes: null,
        extraPaxRateMinor: 50_000,
        extraHourRateMinor: null,
        requestedPax: 50,
        packageTerms: {
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          allowExtraHours: false,
          extraPaxRateMinor: 50_000,
          extraHourRateMinor: null,
        },
      },
    ],
  });
  const firstQuoteTotal = await total();
  assert.equal(estimate.totalMinor, 15_945_000);
  assert.equal(firstQuoteTotal, estimate.totalMinor);
  await pool.query(
    "update event_days_services set requested_pax=65 where event_day_id=$1 and service_id=$2",
    [friday, cateringId],
  );
  assert.equal(await total(), 16_695_000);
  // Own settings never follow a later service rate.
  await reviseServiceFixture(db, boothId, { extra_pax_rate_minor: 6000 });
  assert.equal(await total(), 16_695_000);
  await revisePackageFixture(db, packageId, {}, (terms) =>
    terms.map((term) =>
      term.service_id === boothId
        ? { ...term, extra_pax_rate_minor: "5000" }
        : term,
    ),
  );
  await reviseServiceFixture(db, boothId, { extra_pax_rate_minor: 7000 });
  assert.equal(await total(), 16_695_000);
  // AC-15: a rate-only service uses its per-guest price above the package allowance.
  await reviseServiceFixture(db, boothId, {
    pricing_mode: "rate",
    rate_unit: "pax",
    base_price_minor: 30000,
    included_pax: null,
    included_minutes: null,
    extra_pax_rate_minor: null,
    extra_hour_rate_minor: null,
  });
  await revisePackageFixture(db, packageId, {}, (terms) =>
    terms.map((term) =>
      term.service_id === boothId
        ? {
            ...term,
            pricing_mode: "base_excess" as const,
            rate_unit: null,
            base_price_minor: "0",
            included_minutes: null,
            allow_extra_hours: false,
            extra_hour_rate_minor: null,
            extra_pax_rate_minor: "30000",
          }
        : term,
    ),
  );
  await repinQuoteDaySelection(bookingId, friday, "package", packageId);
  await pool.query(
    "update event_days_services set requested_hours=null where event_day_id=$1 and service_id=$2",
    [friday, boothId],
  );
  assert.equal(await total(), 16_825_000);
});

test("existing quotations and requested days stay usable in every subscription status", async () => {
  // Days from now until expiry: none, active, grace, expired.
  for (const days of [null, 30, -1, -8]) {
    await activateOrganizerSubscription(pool, testOrganizerId);
    const { bookingId, friday, saturday } = await fixture();
    const { quotation } = await read(
      await call(
        `${prefix(bookingId)}/send`,
        "POST",
        await ready(bookingId, [friday, saturday]),
      ),
      200,
    );

    if (days === null)
      await pool.query(
        "delete from organizer_subscriptions where organizer_id = $1",
        [testOrganizerId],
      );
    else
      await activateOrganizerSubscription(pool, testOrganizerId, {
        expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
      });

    for (const path of [
      `/booking-requests/${bookingId}/quotations`,
      `/quotations/${quotation.id}`,
    ])
      await read(await call(path, "GET", undefined, customerCookie), 200);

    for (const action of ["accepted", "withdraw"])
      await read(
        await call(
          `/quotations/${quotation.id}/response`,
          "POST",
          { action, message: null },
          customerCookie,
        ),
        200,
      );

    const { bookingRequest } = await read(
      await call(
        `/booking-requests/${bookingId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    );
    await read(
      await call(
        `/booking-requests/${bookingId}/days/${friday}/requested-change`,
        "POST",
        {
          kind: "reschedule",
          proposedDate: "2099-01-03",
          expectedUpdatedAt: bookingRequest.updatedAt,
        },
        customerCookie,
      ),
      200,
    );
  }

  await activateOrganizerSubscription(pool, testOrganizerId);
});
