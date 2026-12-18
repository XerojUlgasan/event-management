import "dotenv/config";
import { chatMessageSchema } from "@event-management/contracts/messages";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { QuotationPreparation } from "@event-management/contracts/quotations";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import { hashSessionToken } from "../src/utils/session.js";
import {
  grantLegacyAdmin,
  prepareLegacyOrganizer,
} from "./helpers/legacy-admin-fixture.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { testOrganizerId } from "./helpers/test-organizer.js";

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
  setTestConfig({ AI_GATEWAY_API_KEY: undefined });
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
  await pool.query(
    "insert into services (id, organizer_id, slug, name, description, fixed_price_pesos, included_hours, hourly_rate_pesos) values ($1,$2,$3,'DJ','Music',5000,4,500)",
    [serviceId, testOrganizerId, `dj-${serviceId}`],
  );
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
    "insert into event_days (id, booking_request_id, event_date) values ($1,$3,'2099-01-01'),($2,$3,'2099-01-02')",
    [friday, saturday, bookingId],
  );
  await pool.query(
    "insert into event_days_services (event_day_id, service_id, requested_hours, added_by) values ($1,$3,6,'customer'),($2,$3,3,'customer')",
    [friday, saturday, serviceId],
  );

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

function sendInput(preparation: QuotationPreparation) {
  return {
    eventDayId: preparation.eventDayId,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
    currentOffer: preparation.currentOffer,
    expectedDraftRevision: preparation.draft?.revision ?? null,
    terms: null,
    revisionReason: null,
    items: preparation.items.map((i) => i.item),
    requestId: randomUUID(),
    expectedPendingReviewIds: [],
  };
}

async function persistedState(dayId: string) {
  const quotations = await pool.query(
    "select * from event_days_quotations where event_day_id=$1 order by version, id",
    [dayId],
  );
  const items = await pool.query(
    "select i.* from event_days_quotations_items i join event_days_quotations q on q.id=i.quotation_id where q.event_day_id=$1 order by i.quotation_id, i.id",
    [dayId],
  );
  // This suite has its own disposable database and runs these cases sequentially.
  const delivery = await pool.query(
    "select (select count(*)::int from messages) as messages, (select count(*)::int from notifications) as notifications, (select count(*)::int from audit_events where action='quotation.sent') as audits",
  );

  return {
    quotations: quotations.rows,
    items: items.rows,
    delivery: delivery.rows[0],
  };
}

test("daily pricing, history, retry and customer isolation use persisted daily items", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const first = await prepare(bookingId, friday),
    second = await prepare(bookingId, saturday);
  assert.equal(first.items[0]?.amountMinor, 600000);
  assert.equal(second.items[0]?.amountMinor, 500000);
  const fridayInput = sendInput(first),
    saturdayInput = sendInput(second);
  const sent = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        fridayInput,
      ),
      200,
    )
  ).quotation;
  const retried = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        fridayInput,
      ),
      200,
    )
  ).quotation;
  const otherDay = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        saturdayInput,
      ),
      200,
    )
  ).quotation;
  assert.equal(sent.id, retried.id);
  assert.equal(sent.version, 1);
  assert.equal(otherDay.version, 1);
  assert.equal(sent.totalAmountMinor, 600000);
  assert.equal(otherDay.totalAmountMinor, 500000);
  const { conversations } = await read(
    await call(
      `/messages/conversations?bookingRequestId=${bookingId}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  const [thread] = conversations;
  const latest = chatMessageSchema.parse(thread.lastMessage);
  assert.equal(latest.quotationId, otherDay.id);
  assert.equal(latest.eventDayId, saturday);
  const { messages } = await read(
    await call(
      `/messages/conversations/${thread.id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.deepEqual(
    chatMessageSchema
      .array()
      .parse(messages)
      .map((m) => [m.quotationId, m.eventDayId]),
    [
      [sent.id, friday],
      [otherDay.id, saturday],
    ],
  );
  const persisted = await pool.query(
    "select q.event_day_id, q.version, i.name, i.fixed_price_minor::text from event_days_quotations q join event_days_quotations_items i on i.quotation_id=q.id where q.id = $1",
    [sent.id],
  );
  assert.equal(persisted.rows[0].event_day_id, friday);
  assert.equal(persisted.rows[0].name, "DJ");
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as n from messages where quotation_id = $1",
        [sent.id],
      )
    ).rows[0].n,
    1,
  );
  await pool.query(
    "update services set name='Renamed DJ', fixed_price_pesos=9000 where id=$1",
    [serviceId],
  );
  const history = await read(
    await call(
      `/booking-requests/${bookingId}/quotations?eventDayId=${friday}`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );
  assert.equal(history.quotations[0].items[0].name, "DJ");
  await read(
    await call(`/quotations/${sent.id}`, "GET", undefined, otherCookie),
    404,
  );
  await read(
    await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/prepare?eventDayId=${friday}`,
      "GET",
      undefined,
      foreignAdminCookie,
    ),
    404,
  );
  await read(
    await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/send`,
      "POST",
      fridayInput,
      foreignAdminCookie,
    ),
    404,
  );
});

test("failed delivery rolls back the header, items, notification and audit", async () => {
  const { bookingId, friday } = await fixture(false);
  const input = sendInput(await prepare(bookingId, friday));
  const before = await persistedState(friday);
  await read(
    await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/send`,
      "POST",
      input,
    ),
    409,
  );

  assert.deepEqual(before.quotations, []);
  assert.deepEqual(before.items, []);
  assert.deepEqual(await persistedState(friday), before);
});

test("simultaneous sends cannot both replace the same day", async () => {
  const { bookingId, friday } = await fixture();
  const prefix = `/organizer-operations/inquiries/${bookingId}/quotations`;
  const original = (
    await read(
      await call(
        `${prefix}/send`,
        "POST",
        sendInput(await prepare(bookingId, friday)),
      ),
      200,
    )
  ).quotation;
  const preparation = await prepare(bookingId, friday);
  const before = await persistedState(friday);

  const requests = [sendInput(preparation), sendInput(preparation)].map(
    (input) => ({
      ...input,
      revisionReason: "Competing revision",
    }),
  );

  const responses = await Promise.all(
    requests.map((input) =>
      call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        input,
      ),
    ),
  );

  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.match(
    await responses.find((r) => r.status === 409)!.text(),
    /quotation or draft changed/i,
  );

  const winner = (await responses.find((r) => r.status === 200)!.json())
    .quotation;

  assert.equal(winner.previousQuotationId, original.id);
  assert.equal(winner.version, 2);
  const after = await persistedState(friday);
  assert.deepEqual(
    after.quotations.map((q) => [q.id, q.version, q.status]),
    [
      [original.id, 1, "superseded"],
      [winner.id, 2, "sent"],
    ],
  );
  assert.deepEqual(
    after.items.filter((i) => i.quotation_id === original.id),
    before.items,
  );
  assert.ok(after.items.some((i) => i.quotation_id === winner.id));
  assert.deepEqual(after.delivery, {
    messages: before.delivery.messages + 1,
    notifications: before.delivery.notifications + 1,
    audits: before.delivery.audits + 1,
  });
});

async function fridayEdit(bookingId: string, friday: string) {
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
          setup: "Friday stage",
          notes: day.notes,
        },
      },
    });
}

test("an edit racing a revision leaves one pending review on the surviving offer", async () => {
  const { bookingId, friday } = await fixture();
  const sendPath = `/organizer-operations/inquiries/${bookingId}/quotations/send`;
  const original = (
    await read(
      await call(sendPath, "POST", sendInput(await prepare(bookingId, friday))),
      200,
    )
  ).quotation;
  const revision = {
    ...sendInput(await prepare(bookingId, friday)),
    revisionReason: "Revised terms",
    terms: "Balance due on the event date",
  };
  const edit = await fridayEdit(bookingId, friday);
  const [save, send] = await Promise.all([
    edit(),
    call(sendPath, "POST", revision),
  ]);
  await read(save, 200);
  assert.ok([200, 409].includes(send.status));
  const current = send.ok ? (await send.json()).quotation : original;
  const { rows } = await pool.query(
    `select q.id, q.status as offer, r.change_type, r.status as review
       from event_days_quotations q
       join event_days_quotation_reviews r on r.quotation_id=q.id
      where q.event_day_id=$1`,
    [friday],
  );
  assert.deepEqual(rows, [
    { id: current.id, offer: "sent", change_type: "setup", review: "pending" },
  ]);
});

test("a Friday planning edit does not invalidate a prepared Saturday send", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const saturdayInput = sendInput(await prepare(bookingId, saturday));
  const fridayInput = sendInput(await prepare(bookingId, friday));
  const edit = await fridayEdit(bookingId, friday);
  await read(await edit(), 200);
  await read(
    await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/send`,
      "POST",
      fridayInput,
    ),
    409,
  );
  const sent = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        saturdayInput,
      ),
      200,
    )
  ).quotation;
  assert.equal(sent.eventDayId, saturday);
  assert.equal(sent.version, 1);
  assert.equal((await persistedState(friday)).quotations.length, 0);
  assert.equal((await persistedState(saturday)).quotations[0].id, sent.id);
});

test("editing a saved draft retains its quote ID and first delivery stays at version one", async () => {
  const { bookingId, friday } = await fixture();
  const prefix = `/organizer-operations/inquiries/${bookingId}/quotations`;
  const initial = sendInput(await prepare(bookingId, friday));
  const { requestId, expectedPendingReviewIds, ...draftInput } = initial;
  const first = (
    await read(await call(`${prefix}/draft`, "POST", draftInput), 200)
  ).draft;

  const headers = () =>
    pool.query<{ id: string; version: number; status: string }>(
      "select id, version, status from event_days_quotations where event_day_id=$1",
      [friday],
    );

  const {
    rows: [original],
  } = await headers();
  assert.ok(original);
  assert.equal(original.version, 1);
  assert.equal(original.status, "draft");
  await read(
    await call(`/quotations/${original.id}`, "GET", undefined, customerCookie),
    404,
  );

  const editInput = {
    ...draftInput,
    expectedDraftRevision: first.revision,
    items: first.items,
    terms: "Adjusted draft terms",
  };
  const edited = (
    await read(await call(`${prefix}/draft`, "POST", editInput), 200)
  ).draft;
  assert.notEqual(edited.revision, first.revision);
  assert.equal(edited.items[0].id, first.items[0].id);
  assert.deepEqual((await headers()).rows, [original]);
  await read(await call(`${prefix}/draft`, "POST", editInput), 409);

  const send = {
    ...editInput,
    expectedDraftRevision: edited.revision,
    items: edited.items,
    requestId,
    expectedPendingReviewIds,
  };
  const sent = (await read(await call(`${prefix}/send`, "POST", send), 200))
    .quotation;
  assert.equal(sent.id, original.id);
  assert.equal(sent.version, 1);
  assert.equal(sent.items[0].id, first.items[0].id);
  assert.equal(
    (await read(await call(`${prefix}/send`, "POST", send), 200)).quotation.id,
    original.id,
  );
  await read(
    await call(`${prefix}/send`, "POST", { ...send, terms: "Changed replay" }),
    409,
  );
  const associated = await pool.query(
    "select m.quotation_id, n.source_event_id, a.entity_id from messages m join notifications n on n.source_event_id=m.quotation_id join audit_events a on a.entity_id=m.quotation_id and a.action='quotation.sent' where m.quotation_id=$1 and a.id=$2",
    [original.id, requestId],
  );
  assert.deepEqual(associated.rows, [
    {
      quotation_id: original.id,
      source_event_id: original.id,
      entity_id: original.id,
    },
  ]);
});

test("drafts leave reviews pending and stale keep cannot clear a later review", async () => {
  const { bookingId, friday } = await fixture();
  const initial = sendInput(await prepare(bookingId, friday));
  const quote = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        initial,
      ),
      200,
    )
  ).quotation;
  const firstReview = randomUUID();
  await pool.query(
    "insert into event_days_quotation_reviews (id, quotation_id, change_type, previous_snapshot, current_snapshot, changed_by) values ($1,$2,'venue',$3,$4,$5)",
    [
      firstReview,
      quote.id,
      JSON.stringify({ name: "Garden", price: 1500000 }),
      JSON.stringify({ name: "Ballroom", price: 2500000 }),
      adminId,
    ],
  );
  const prefix = `/organizer-operations/inquiries/${bookingId}/quotations`;
  const comparison = await read(
    await call(`${prefix}/comparison?eventDayId=${friday}`),
    200,
  );
  assert.equal(comparison.reviews[0].id, firstReview);
  const preparation = await prepare(bookingId, friday);
  const draft = sendInput(preparation);
  const {
    requestId: _requestId,
    expectedPendingReviewIds: _expected,
    ...draftInput
  } = draft;

  const unpriced = {
    ...draftInput,
    revisionReason: "Venue changed",
    items: draftInput.items.map((item) => ({ ...item, fixedPriceMinor: null })),
  };

  await read(await call(`${prefix}/draft`, "POST", unpriced), 400);
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as n from event_days_quotations where event_day_id=$1 and status='draft'",
        [friday],
      )
    ).rows[0].n,
    0,
  );
  const saved = await read(
    await call(`${prefix}/draft`, "POST", {
      ...draftInput,
      revisionReason: "Venue changed",
    }),
    200,
  );
  assert.equal(saved.draft.eventDayId, friday);
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [firstReview],
      )
    ).rows[0].status,
    "pending",
  );
  const workflowPath = `/organizer-operations/inquiries/${bookingId}/workflow`;
  const workflow = inquiryWorkflowSchema.parse(
    await read(await call(workflowPath), 200),
  );

  const day = workflow.days.find(({ id }) => id === friday);

  assert.ok(day);
  await read(
    await call(workflowPath, "POST", {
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
          setup: "Add a raised stage",
          notes: day.notes,
        },
      },
    }),
    200,
  );
  const {
    rows: [laterReview],
  } = await pool.query<{ id: string }>(
    "select id from event_days_quotation_reviews where quotation_id=$1 and change_type='setup'",
    [quote.id],
  );
  assert.ok(laterReview);
  const keep = {
    eventDayId: friday,
    quotationId: quote.id,
    expectedQuotationUpdatedAt: comparison.quotation.updatedAt,
    expectedPendingReviewIds: [firstReview],
  };
  await read(await call(`${prefix}/keep`, "POST", keep), 409);
  const statuses = await pool.query(
    "select status from event_days_quotation_reviews where quotation_id=$1 order by id",
    [quote.id],
  );
  assert.deepEqual(
    statuses.rows.map((row) => row.status),
    ["pending", "pending"],
  );
  const kept = await read(
    await call(`${prefix}/keep`, "POST", {
      ...keep,
      expectedPendingReviewIds: [firstReview, laterReview.id],
    }),
    200,
  );
  assert.ok(
    kept.reviews.every(
      (review: { status: string }) => review.status === "no_revision_needed",
    ),
  );
});

test("failed revision delivery preserves the sent quote and pending review until a successful retry", async () => {
  const { bookingId, friday } = await fixture();
  const originalInput = sendInput(await prepare(bookingId, friday));
  const original = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        originalInput,
      ),
      200,
    )
  ).quotation;
  const reviewId = randomUUID();
  await pool.query(
    "insert into event_days_quotation_reviews (id, quotation_id, change_type, previous_snapshot, current_snapshot, changed_by) values ($1,$2,'venue',$3,$4,$5)",
    [
      reviewId,
      original.id,
      JSON.stringify({ name: "Garden" }),
      JSON.stringify({ name: "Ballroom" }),
      adminId,
    ],
  );
  const next = sendInput(await prepare(bookingId, friday));
  const revision = {
    ...next,
    revisionReason: "Venue changed",
    expectedPendingReviewIds: [reviewId],
  };
  const before = await persistedState(friday);
  assert.equal(before.quotations.length, 1);
  assert.ok(before.items.length > 0);
  await pool.query(
    "create function quote_test_fail_delivery() returns trigger language plpgsql as $$ begin raise exception 'simulated delivery failure'; end $$; create trigger quote_test_fail_delivery before insert on notifications for each row execute function quote_test_fail_delivery()",
  );

  try {
    const failed = await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/send`,
      "POST",
      revision,
    );
    assert.equal(failed.status, 500, await failed.text());
  } finally {
    await pool.query(
      "drop trigger quote_test_fail_delivery on notifications; drop function quote_test_fail_delivery()",
    );
  }

  assert.equal(
    (
      await pool.query("select status from event_days_quotations where id=$1", [
        original.id,
      ])
    ).rows[0].status,
    "sent",
  );
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [reviewId],
      )
    ).rows[0].status,
    "pending",
  );
  assert.deepEqual(await persistedState(friday), before);
  const replacement = (
    await read(
      await call(
        `/organizer-operations/inquiries/${bookingId}/quotations/send`,
        "POST",
        revision,
      ),
      200,
    )
  ).quotation;
  assert.equal(replacement.previousQuotationId, original.id);
  const afterSend = await persistedState(friday);
  assert.equal(afterSend.quotations.length, 2);
  assert.deepEqual(
    afterSend.items.filter((i) => i.quotation_id === original.id),
    before.items,
  );
  assert.ok(afterSend.items.some((i) => i.quotation_id === replacement.id));
  assert.deepEqual(afterSend.delivery, {
    messages: before.delivery.messages + 1,
    notifications: before.delivery.notifications + 1,
    audits: before.delivery.audits + 1,
  });
  assert.equal(
    (
      await pool.query("select status from event_days_quotations where id=$1", [
        original.id,
      ])
    ).rows[0].status,
    "superseded",
  );
  assert.equal(
    (
      await pool.query(
        "select status from event_days_quotation_reviews where id=$1",
        [reviewId],
      )
    ).rows[0].status,
    "revised",
  );
  await read(
    await call(
      `/organizer-operations/inquiries/${bookingId}/quotations/send`,
      "POST",
      revision,
    ),
    200,
  );
  assert.deepEqual(await persistedState(friday), afterSend);
});
