import { priceBookingDay } from "@event-management/contracts/booking-day-price";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import {
  inquiryWorkflowSchema,
  type EventDayPlan,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
  type QuotationItemInput,
} from "@event-management/contracts/quotations";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { buildNotificationEmail } from "../src/services/notifications/build-notification-email.js";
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
let adminId: string;
let customerCookie: string;
let otherCookie: string;
let memberCookie: string;
let foreignAdminCookie: string;
let foreignOrganizerId: string;
let customerId: string;
let serviceId: string;
let secondServiceId: string;
let thirdServiceId: string;
let venueId: string;
let packageId: string;
let legacy: {
  bookingId: string;
  dayId: string;
  quoteId: string;
  lineId: string;
};
const choicesMigration = "20261226130000_booking_day_choices";

const migratedFixtures: {
  status: "sent" | "accepted" | "draft" | "unreviewed" | "stale";
  bookingId: string;
  dayId: string;
  quoteId: string;
  updatedAt: string;
  snapshot: unknown;
}[] = [];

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

  const migrations = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const migration of migrations.filter((name) => name < choicesMigration))
    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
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
  adminCookie = admin.cookie;
  adminId = admin.id;
  const customer = await session("customer");
  customerId = customer.id;
  customerCookie = customer.cookie;
  otherCookie = (await session("customer")).cookie;
  const member = await session("customer");
  memberCookie = member.cookie;
  await pool.query(
    "insert into organizer_memberships (organizer_id,user_id,role) values ($1,$2,'customer')",
    [testOrganizerId, member.id],
  );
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
    "insert into services (id, organizer_id, slug, name, description, pricing_mode, base_price_minor, included_minutes, extra_hour_rate_minor) values ($1,$2,$3,'DJ','Music','base_excess',500000,240,50000)",
    [serviceId, testOrganizerId, `dj-${serviceId}`],
  );
  secondServiceId = randomUUID();
  thirdServiceId = randomUUID();
  venueId = randomUUID();
  packageId = randomUUID();
  await pool.query(
    `insert into services (id, organizer_id, slug, name, description, pricing_mode, base_price_minor, published_at)
     values ($1,$3,'sound','Sound','Audio','fixed',50000,now()),($2,$3,'lighting','Lighting','Lights','fixed',75000,now())`,
    [secondServiceId, thirdServiceId, testOrganizerId],
  );
  await pool.query(
    "insert into venues (id, organizer_id, slug, name, fixed_price_pesos, published_at) values ($1,$2,'hall','Hall',1000,now())",
    [venueId, testOrganizerId],
  );
  await pool.query(
    "insert into packages (id, organizer_id, slug, name, price, max_guests, published_at) values ($1,$2,'package','Reception',2000,60,now())",
    [packageId, testOrganizerId],
  );

  const { bookingId, friday, saturday } = await fixture();
  const legacyPackage = randomUUID();
  await pool.query(
    "insert into packages (id,organizer_id,name,slug,max_guests,price,addons) values ($1,$2,'Legacy bundle','legacy-bundle',50,1000,$3)",
    [
      legacyPackage,
      testOrganizerId,
      JSON.stringify([
        { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 5_000 },
      ]),
    ],
  );
  await pool.query("update event_days set status='cancelled' where id=$1", [
    saturday,
  ]);
  await pool.query("update event_days set guest_count=60 where id=$1", [
    friday,
  ]);
  await pool.query("delete from event_days_services where event_day_id=$1", [
    friday,
  ]);
  await pool.query(
    "insert into event_days_package (event_day_id,package_id,added_by) values ($1,$2,'customer')",
    [friday, legacyPackage],
  );
  await pool.query(
    "update event_days set decision_at=now(),decision_by=$2,decision_snapshot=public.event_day_decision_scope(id) where id=$1",
    [friday, adminId],
  );
  const quoteId = randomUUID();
  const sectionId = randomUUID();
  const lineId = randomUUID();
  await pool.query(
    "insert into booking_quotations (id,booking_request_id,version,created_by) values ($1,$2,1,$3)",
    [quoteId, bookingId, adminId],
  );
  const {
    rows: [oldPackage],
  } = await pool.query("select * from packages where id=$1", [legacyPackage]);
  const oldDay = {
    date: "2099-01-01",
    guestCount: 60,
    startsAt: "2099-01-01T08:00:00.000Z",
    endsAt: "2099-01-01T10:00:00.000Z",
    setup: null,
  };

  const legacyHash = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");

  const scopeRevision = legacyHash({
    organizerId: testOrganizerId,
    customerId,
    day: {
      id: friday,
      date: oldDay.date,
      timeZone: "Asia/Manila",
      notes: null,
      guestCount: oldDay.guestCount,
      setup: null,
      startsAt: oldDay.startsAt,
      endsAt: oldDay.endsAt,
    },
    package: [legacyPackage, "customer", null],
    services: [],
  });
  const pricingRevision = legacyHash({
    package: [
      legacyPackage,
      oldPackage.updated_at,
      oldPackage.price,
      oldPackage.contents,
      oldPackage.duration_minutes,
      oldPackage.default_down_payment_minor,
      oldPackage.venue_id,
      oldPackage.venue_is_optional,
      oldPackage.archived_at,
    ],
    services: [],
  });
  await pool.query(
    "insert into event_days_quotations (id,booking_quotation_id,event_day_id,reviewed_at,day_snapshot) values ($1,$2,$3,now(),$4)",
    [
      sectionId,
      quoteId,
      friday,
      JSON.stringify({
        ...oldDay,
        eventDate: oldDay.date,
        scopeRevision,
        pricingRevision,
      }),
    ],
  );
  await pool.query(
    "insert into event_days_quotations_items (id,quotation_id,item_type,package_id,name,fixed_price_minor,sort_order) values ($1,$2,'package',$3,'Legacy bundle',150000,0)",
    [lineId, sectionId, legacyPackage],
  );
  await pool.query(
    "update booking_quotations set status='sent',sent_at=now() where id=$1",
    [quoteId],
  );

  const catalogRevisionPart = (row: typeof oldPackage, fields: string[]) =>
    fields.map((field) => row[field]);

  const {
    rows: [standardPackage],
  } = await pool.query("select * from packages where id=$1", [packageId]);
  const {
    rows: [standardVenue],
  } = await pool.query("select * from venues where id=$1", [venueId]);

  for (const status of [
    "sent",
    "accepted",
    "draft",
    "unreviewed",
    "stale",
  ] as const) {
    const seeded = await fixture();
    await pool.query("update event_days set status='cancelled' where id=$1", [
      seeded.saturday,
    ]);
    const unreviewed = status === "unreviewed";
    const {
      rows: [standardService],
    } = await pool.query("select * from services where id=$1", [serviceId]);

    if (!unreviewed)
      await pool.query(
        "delete from event_days_services where event_day_id=$1",
        [seeded.friday],
      );

    await pool.query(
      "insert into event_days_package (event_day_id,package_id,added_by) values ($1,$2,'customer')",
      [seeded.friday, packageId],
    );
    await pool.query(
      "insert into event_days_venue (event_day_id,venue_id,added_by) values ($1,$2,'customer')",
      [seeded.friday, venueId],
    );
    const {
      rows: [oldDecision],
    } = await pool.query(
      "update event_days set decision_at=now(),decision_by=$2,decision_snapshot=public.event_day_decision_scope(id) where id=$1 returning decision_snapshot,updated_at::text",
      [seeded.friday, adminId],
    );

    const header = randomUUID();
    const section = randomUUID();
    await pool.query(
      "insert into booking_quotations (id,booking_request_id,version,created_by) values ($1,$2,1,$3)",
      [header, seeded.bookingId, adminId],
    );
    const snapshot = {
      ...oldDay,
      guestCount: null,
      eventDate: oldDay.date,
      scopeRevision: legacyHash({
        organizerId: testOrganizerId,
        customerId,
        day: {
          id: seeded.friday,
          date: oldDay.date,
          timeZone: "Asia/Manila",
          notes: null,
          guestCount: null,
          setup: null,
          startsAt: oldDay.startsAt,
          endsAt: oldDay.endsAt,
        },
        package: [packageId, "customer", null],
        venue: [venueId, "customer", null],
        services: unreviewed ? [[serviceId, "6", null, "customer", null]] : [],
      }),
      pricingRevision: legacyHash({
        package: catalogRevisionPart(standardPackage, [
          "id",
          "updated_at",
          "price",
          "contents",
          "duration_minutes",
          "default_down_payment_minor",
          "venue_id",
          "venue_is_optional",
          "archived_at",
        ]),
        venue: catalogRevisionPart(standardVenue, [
          "id",
          "updated_at",
          "fixed_price_pesos",
          "archived_at",
        ]),
        services: unreviewed
          ? [
              catalogRevisionPart(standardService, [
                "id",
                "updated_at",
                "pricing_mode",
                "base_price_minor",
                "included_pax",
                "included_minutes",
                "extra_pax_rate_minor",
                "extra_hour_rate_minor",
                "maximum_pax",
                "maximum_minutes",
                "rate_unit",
                "minimum_pax",
                "archived_at",
              ]),
            ]
          : [],
      }),
    };
    await pool.query(
      "insert into event_days_quotations (id,booking_quotation_id,event_day_id,reviewed_at,day_snapshot) values ($1,$2,$3,case when $5 then null else now() end,$4)",
      [section, header, seeded.friday, JSON.stringify(snapshot), unreviewed],
    );
    await pool.query(
      "insert into event_days_quotations_items (quotation_id,item_type,package_id,venue_id,name,fixed_price_minor,sort_order) values ($1,'package',$2,null,'Reception',200000,0),($1,'venue',null,$3,'Hall',100000,1)",
      [section, packageId, venueId],
    );

    if (unreviewed)
      await pool.query(
        "insert into event_days_quotations_items (quotation_id,item_type,service_id,name,description,fixed_price_minor,total_hours,sort_order) values ($1,'service',$2,'DJ','Music',600000,6,2)",
        [section, serviceId],
      );

    if (status !== "draft" && !unreviewed)
      await pool.query(
        "update booking_quotations set status='sent',sent_at=now() where id=$1",
        [header],
      );

    if (status === "accepted")
      await pool.query(
        "update booking_quotations set customer_response='accepted',responded_by=$2,responded_at=now() where id=$1",
        [header, customerId],
      );

    if (status === "stale") {
      await pool.query(
        "update event_days set notes='Changed after the decision' where id=$1",
        [seeded.friday],
      );
      await pool.query(
        "update event_days set decision_at=now(),decision_by=$2,decision_snapshot=$3 where id=$1",
        [seeded.friday, adminId, oldDecision.decision_snapshot],
      );
    }

    migratedFixtures.push({
      status,
      bookingId: seeded.bookingId,
      dayId: seeded.friday,
      quoteId: header,
      updatedAt: oldDecision.updated_at,
      snapshot: oldDecision.decision_snapshot,
    });
  }

  // A Planning save that already read its day must finish while this waits.
  const save = await pool.connect();

  try {
    await save.query("begin");
    await save.query("select id from event_days where id=$1 for update", [
      friday,
    ]);
    await save.query("select * from event_days_package where event_day_id=$1", [
      friday,
    ]);

    const migrating = pool.query(
      await readFile(
        new URL(`${choicesMigration}/migration.sql`, root),
        "utf8",
      ),
    );

    const settled = migrating.then(
      () => null,
      (error: unknown) => error,
    );

    await new Promise((resolve) => setTimeout(resolve, 300));
    await save.query(
      "update event_days set guest_count=guest_count where id=$1",
      [friday],
    );
    await save.query(
      "update event_days_venue set notes=notes where event_day_id=$1",
      [friday],
    );
    await save.query("commit");
    assert.equal(await settled, null);
  } finally {
    save.release(true);
  }

  for (const migration of migrations.filter((name) => name > choicesMigration))
    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );

  legacy = { bookingId, dayId: friday, quoteId, lineId };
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

async function fixture(
  withConversation = true,
  source: "storefront" | "manual" = "storefront",
) {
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
  await pool.query(
    "insert into event_days_services (event_day_id, service_id, requested_hours, added_by) values ($1,$3,6,'customer'),($2,$3,3,'customer')",
    [friday, saturday, serviceId],
  );

  if (withConversation)
    await pool.query(
      "insert into conversations (organizer_id, booking_request_id, customer_id) values ($1,$2,$3)",
      [testOrganizerId, bookingId, customerId],
    );

  await recordSubmissionAudit(pool, bookingId, source);

  return { bookingId, friday, saturday };
}

test("booking quotation protects drafts, pricing and customer response", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const prefix = `/organizer-operations/inquiries/${bookingId}/quotations`;

  const prepare = async (eventDayId: string) =>
    (await read(await call(`${prefix}/prepare?eventDayId=${eventDayId}`), 200))
      .preparation;

  const draftInput = (p: any) => ({
    eventDayId: p.eventDayId,
    expectedScopeRevision: p.expectedScopeRevision,
    expectedPricingRevision: p.expectedPricingRevision,
    expectedDayUpdatedAt: p.expectedDayUpdatedAt,
    currentOffer: p.currentOffer,
    expectedDraftRevision: p.draft?.revision ?? null,
    terms: null,
    revisionReason: null,
    reviewed: true,
    items: p.items.map((entry: any) => entry.item),
  });

  const first = draftInput(await prepare(friday));

  const tampered = {
    ...first,
    items: first.items.map((item: any) => ({ ...item, fixedPriceMinor: 1 })),
  };

  await read(await call(`${prefix}/draft`, "POST", tampered), 400);
  const savedFirst = (
    await read(await call(`${prefix}/draft`, "POST", first), 200)
  ).draft;
  const second = draftInput(await prepare(saturday));
  const savedSecond = (
    await read(await call(`${prefix}/draft`, "POST", second), 200)
  ).draft;

  const draft = await pool.query(
    "select id from booking_quotations where booking_request_id=$1 and status='draft'",
    [bookingId],
  );
  assert.equal(draft.rowCount, 1);
  await read(
    await call(
      `/quotations/${draft.rows[0].id}`,
      "GET",
      undefined,
      customerCookie,
    ),
    404,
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
  assert.deepEqual(history.quotations, []);

  const input = {
    requestId: randomUUID(),
    days: [
      {
        eventDayId: friday,
        expectedDraftRevision: savedFirst.revision,
        expectedPendingReviewIds: [],
      },
      {
        eventDayId: saturday,
        expectedDraftRevision: savedSecond.revision,
        expectedPendingReviewIds: [],
      },
    ],
    terms: null,
    expiryDays: 7,
    downPayment: { type: "percentage", value: 25 },
  };
  const confirmationPath = `${inquiryPath(bookingId)}/confirmation`;
  assert.match(
    (await read(await call(`${prefix}/send`, "POST", input), 409)).error,
    /Confirm every requested day/,
  );
  await changeDay(bookingId, { kind: "confirm_day", eventDayId: friday });
  await read(await call(`${prefix}/send`, "POST", input), 409);
  await changeDay(bookingId, { kind: "confirm_day", eventDayId: saturday });
  assert.equal(
    confirmationStateSchema.parse(await read(await call(confirmationPath), 200))
      .canConfirm,
    false,
  );
  const sent = (await read(await call(`${prefix}/send`, "POST", input), 200))
    .quotation;
  assert.equal(sent.id, draft.rows[0].id);
  assert.equal(sent.days.length, 2);
  assert.deepEqual(
    new Set(sent.days.map((day: any) => day.eventDayId)),
    new Set([friday, saturday]),
  );
  assert.equal(sent.totalAmountMinor, 1100000);
  assert.equal(sent.downPaymentMinor, 275000);
  assert.equal(sent.expiryDays, 7);
  const responsePath = `/quotations/${sent.id}/response`;
  await read(
    await call(
      responsePath,
      "POST",
      { action: "accepted", message: null },
      otherCookie,
    ),
    404,
  );
  await read(
    await call(
      responsePath,
      "POST",
      { action: "accepted", message: null },
      adminCookie,
    ),
    404,
  );
  const accepted = (
    await read(
      await call(
        responsePath,
        "POST",
        { action: "accepted", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.equal(accepted.customerResponse, "accepted");
  assert.equal(accepted.canWithdraw, true);
  const withdrawn = (
    await read(
      await call(
        responsePath,
        "POST",
        { action: "withdraw", message: null },
        customerCookie,
      ),
      200,
    )
  ).quotation;
  assert.ok(withdrawn.withdrawnAt);
  assert.equal(withdrawn.canWithdraw, false);
  await read(
    await call(
      responsePath,
      "POST",
      { action: "withdraw", message: null },
      customerCookie,
    ),
    409,
  );
  const answers = await pool.query<{ response: string; emails: number }>(
    `select n.payload->>'response' as response,
        count(e.notification_id)::int as emails
      from notifications n
      left join notification_emails e on e.notification_id = n.id
      where n.type = 'quotation_responded' and n.payload->>'quotationId' = $1
      group by n.source_event_id, n.payload, n.created_at
      order by n.created_at`,
    [sent.id],
  );
  assert.deepEqual(
    answers.rows.map(({ response }) => response),
    ["accepted", "withdrawn"],
  );
  assert.ok(answers.rows.every(({ emails }) => emails > 0));

  setTestConfig({ WEB_ORIGIN: "https://app.example.test" });
  const { rows: stored } = await pool.query(
    `select distinct on (n.source_event_id) n.*, o.name as organizer_name
      from notifications n join organizers o on o.id = n.organizer_id
      where n.payload->>'quotationId' = $1`,
    [sent.id],
  );

  const emails = await Promise.all(
    stored.map((row) => buildNotificationEmail(db, row)),
  );

  assert.equal(emails.length, 3);

  for (const email of emails) assert.match(email!.text, /₱11,000\.00/);

  const quotationEmail = emails.find((email) =>
    email!.subject.includes("quotation is ready"),
  );

  assert.match(quotationEmail!.text, /Down payment: ₱2,750\.00/);
  assert.match(quotationEmail!.text, /Valid until: \w+ \d+, \d{4}/);
  assert.match(
    quotationEmail!.text,
    new RegExp(`/app/messages\\?conversation=[^&]+&quotation=${sent.id}`),
  );
  assert.ok(
    emails.some((email) => email!.subject.includes("accepted your quotation")),
  );
  assert.ok(
    emails.some((email) => email!.subject.includes("withdrew their quotation")),
  );
});

const inquiryPath = (bookingId: string) =>
  `/organizer-operations/inquiries/${bookingId}`;

async function workflow(bookingId: string) {
  return inquiryWorkflowSchema.parse(
    await read(await call(`${inquiryPath(bookingId)}/workflow`), 200),
  );
}

async function changeDay(
  bookingId: string,
  action: InquiryWorkflowAction,
  status = 200,
  cookie = adminCookie,
) {
  const current = await workflow(bookingId);

  return read(
    await call(
      `${inquiryPath(bookingId)}/workflow`,
      "POST",
      {
        requestId: randomUUID(),
        expectedRevision: current.revision,
        expectedBookingRevision: current.bookingRevision,
        action,
      },
      cookie,
    ),
    status,
  );
}

async function preparation(bookingId: string, eventDayId: string) {
  return quotationPreparationSchema.parse(
    (
      await read(
        await call(
          `${inquiryPath(bookingId)}/quotations/prepare?eventDayId=${eventDayId}`,
        ),
        200,
      )
    ).preparation,
  );
}

async function deliver(
  bookingId: string,
  repricedDay?: string,
  adjustments: number[] = [],
  editItems: (
    items: QuotationItemInput[],
    dayId: string,
  ) => QuotationItemInput[] = (items) => items,
) {
  const days = [];
  const state = await workflow(bookingId);

  for (const day of state.days.filter(
    ({ status }) => status === "requested" || status === "scheduled",
  )) {
    if (
      day.status === "requested" &&
      !state.dayDecisions.find(({ eventDayId }) => eventDayId === day.id)
        ?.confirmedAt
    )
      await changeDay(bookingId, { kind: "confirm_day", eventDayId: day.id });

    const basis = await preparation(bookingId, day.id);

    const items = editItems(
      basis.items.map(({ item }) => item),
      day.id,
    );

    for (const adjustment of day.id === repricedDay ? adjustments : []) {
      items.push({
        id: randomUUID(),
        type: adjustment >= 0 ? "fee" : "discount",
        packageId: null,
        venueId: null,
        serviceId: null,
        name: adjustment >= 0 ? "Evening staffing" : "Repeat booking discount",
        description: null,
        fixedPriceMinor: Math.abs(adjustment),
        totalHours: null,
        sortOrder: items.length,
      });
    }

    const { draft } = await read(
      await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
        eventDayId: day.id,
        expectedScopeRevision: basis.expectedScopeRevision,
        expectedPricingRevision: basis.expectedPricingRevision,
        expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
        currentOffer: basis.currentOffer,
        expectedDraftRevision: basis.draft?.revision ?? null,
        terms: null,
        revisionReason: day.id === repricedDay ? "Updated booking terms" : null,
        reviewed: true,
        items,
      }),
      200,
    );

    days.push({
      eventDayId: day.id,
      expectedDraftRevision: draft.revision,
      expectedPendingReviewIds: [],
    });
  }

  return bookingQuotationSchema.parse(
    (
      await read(
        await call(`${inquiryPath(bookingId)}/quotations/send`, "POST", {
          requestId: randomUUID(),
          days,
          terms: null,
          expiryDays: null,
          downPayment: { type: "percentage", value: 25 },
        }),
        200,
      )
    ).quotation,
  );
}

async function answer(
  id: string,
  action: "accepted" | "declined" | "withdraw",
  status = 200,
) {
  return read(
    await call(
      `/quotations/${id}/response`,
      "POST",
      {
        action,
        message: null,
      },
      customerCookie,
    ),
    status,
  );
}

async function confirm(bookingId: string, quotationId: string, status = 200) {
  const result = await read(
    await call(`${inquiryPath(bookingId)}/confirmation`, "POST", {
      quotationId,
    }),
    status,
  );

  return status === 200 ? confirmationStateSchema.parse(result) : result;
}

test("one booking confirmation schedules both days and concurrent retries deliver once", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const quotation = await deliver(bookingId);
  assert.equal(quotation.totalAmountMinor, 1_100_000);
  assert.equal(quotation.downPaymentMinor, 275_000);

  await confirm(bookingId, quotation.id, 409);
  const accepted = await answer(quotation.id, "accepted");
  assert.equal(accepted.quotation.canWithdraw, true);
  const [first, second] = await Promise.all([
    confirm(bookingId, quotation.id),
    confirm(bookingId, quotation.id),
  ]);
  assert.deepEqual(first, second);
  assert.equal(first.confirmed?.quotation.id, quotation.id);
  assert.equal(first.currentQuotation?.canWithdraw, false);
  assert.deepEqual(await confirm(bookingId, quotation.id), first);
  await answer(quotation.id, "withdraw", 409);
  await changeDay(
    bookingId,
    { kind: "decline_day", eventDayId: friday, reason: "Use cancellation" },
    409,
  );

  const state = await workflow(bookingId);
  assert.deepEqual(
    state.days.map(({ status }) => status),
    ["scheduled", "scheduled"],
  );
  const briefs = await pool.query(
    `select brief.event_day_id, section.booking_quotation_id
       from inquiry_event_briefs brief join event_days_quotations section
         on section.id = brief.quotation_id where brief.booking_request_id = $1`,
    [bookingId],
  );
  assert.deepEqual(
    new Set(briefs.rows.map(({ event_day_id }) => event_day_id)),
    new Set([friday, saturday]),
  );
  assert.ok(
    briefs.rows.every(
      ({ booking_quotation_id }) => booking_quotation_id === quotation.id,
    ),
  );
  const { rows: notifications } = await pool.query(
    `select n.*, o.name as organizer_name,
      (select count(*)::int from messages m join conversations c on c.id=m.conversation_id
       where c.booking_request_id=$1::text::uuid and m.inquiry_milestone='booking_confirmed') as milestones
      from notifications n join organizers o on o.id=n.organizer_id
      join notification_emails e on e.notification_id=n.id
      where n.payload->>'bookingRequestId'=$1 and n.type='booking_confirmed'`,
    [bookingId],
  );
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].milestones, 1);
  assert.deepEqual(notifications[0].payload.dates, [
    "2099-01-01",
    "2099-01-02",
  ]);
  const email = await buildNotificationEmail(db, notifications[0]);
  assert.match(email!.text, /Your booking is confirmed/);
  await assert.rejects(
    pool.query("update booking_quotations set withdrawn_at=now() where id=$1", [
      quotation.id,
    ]),
    { code: "23514" },
  );
});

for (const decision of ["accepted", "declined", "withdraw"] as const) {
  test(`scheduled prices stay pinned until the whole replacement is confirmed after ${decision}`, async () => {
    const { bookingId, friday, saturday } = await fixture();

    const originalDay = (await workflow(bookingId)).days.find(
      ({ id }) => id === saturday,
    )!;

    await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
    const original = await deliver(bookingId, friday, [5_000]);
    await answer(original.id, "accepted");
    await confirm(bookingId, original.id);

    await changeDay(bookingId, {
      kind: "save_day",
      eventDayId: null,
      day: {
        date: originalDay.date,
        startsAt: originalDay.startsAt,
        endsAt: originalDay.endsAt,
        guestCount: originalDay.guestCount,
        venueId: null,
        packageId: null,
        setup: null,
        notes: null,
        services: [{ serviceId, requestedHours: 3 }],
      },
    });
    const prep = await preparation(bookingId, friday);
    assert.equal(prep.agreedAmountMinor, 605_000);
    assert.deepEqual(
      prep.items.map(({ item }) => item.fixedPriceMinor),
      [500_000, 100_000, 5_000],
    );

    // A newer catalog price must not silently replace the amount already agreed.
    await pool.query(
      "update services set base_price_minor=700000 where id=$1",
      [serviceId],
    );

    try {
      assert.deepEqual(
        (await preparation(bookingId, friday)).items.map(
          ({ item }) => item.fixedPriceMinor,
        ),
        [500_000, 100_000, 5_000],
      );
      const replacement = await deliver(bookingId, friday, [-10_000]);
      assert.equal(replacement.version, 2);
      assert.equal(replacement.canRespond, true);
      assert.deepEqual(
        replacement.days.map(({ totalAmountMinor }) => totalAmountMinor),
        [595_000, 700_000],
      );
      assert.deepEqual(
        replacement.days.map(({ agreedAmountMinor }) => agreedAmountMinor),
        [605_000, undefined],
      );
      const customerQuote = await read(
        await call(
          `/quotations/${replacement.id}`,
          "GET",
          undefined,
          customerCookie,
        ),
        200,
      );
      assert.equal(
        bookingQuotationSchema.parse(customerQuote.quotation).days[0]
          .agreedAmountMinor,
        605_000,
      );

      const heldVersion = async () =>
        confirmationStateSchema.parse(
          await read(await call(`${inquiryPath(bookingId)}/confirmation`), 200),
        ).confirmed?.quotation.version;

      assert.equal(await heldVersion(), 1);
      assert.equal((await workflow(bookingId)).days[0].status, "scheduled");

      if (decision === "withdraw") {
        assert.equal(
          (await answer(replacement.id, "accepted")).quotation.canWithdraw,
          true,
        );
        assert.ok(
          (await answer(replacement.id, "withdraw")).quotation.withdrawnAt,
        );
        assert.equal(await heldVersion(), 1);
        await confirm(bookingId, replacement.id, 409);
      } else {
        await answer(replacement.id, decision);
        assert.equal(await heldVersion(), 1);

        if (decision === "accepted") {
          const result = await confirm(bookingId, replacement.id);
          assert.equal(result.confirmed?.quotation.version, 2);
          assert.equal(
            result.confirmed?.quotation.days[0].agreedAmountMinor,
            undefined,
          );
          assert.equal(
            (await preparation(bookingId, friday)).agreedAmountMinor,
            595_000,
          );
          const { rows } = await pool.query(
            `select q.version from inquiry_event_briefs b
             join event_days_quotations s on s.id=b.quotation_id
             join booking_quotations q on q.id=s.booking_quotation_id
             where b.event_day_id=$1 order by q.version`,
            [friday],
          );
          assert.deepEqual(
            rows.map(({ version }) => version),
            [1, 2],
          );
        } else {
          await confirm(bookingId, replacement.id, 409);
          assert.equal(
            (await preparation(bookingId, friday)).agreedAmountMinor,
            605_000,
          );
        }
      }
    } finally {
      await pool.query(
        "update services set base_price_minor=500000 where id=$1",
        [serviceId],
      );
    }
  });
}

test("decline validates access and reason, outdates the offer, and closes the last open day", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const sent = await deliver(bookingId);
  const action = {
    kind: "decline_day",
    eventDayId: friday,
    reason: "  Venue is unavailable  ",
  } as const;
  await changeDay(bookingId, action, 403, memberCookie);
  await changeDay(bookingId, action, 404, foreignAdminCookie);
  await changeDay(bookingId, { ...action, reason: "" }, 400);
  await changeDay(bookingId, { ...action, reason: "x".repeat(501) }, 400);
  const declined = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, action),
  );
  assert.equal(declined.days[0].status, "declined");
  assert.equal(declined.days[0].declineReason, "Venue is unavailable");
  const { notifications } = await read(
    await call("/notifications", "GET", undefined, customerCookie),
    200,
  );
  assert.ok(
    notifications.some(
      ({ type, payload }: { type: string; payload: Record<string, unknown> }) =>
        type === "event_day_declined" &&
        payload.eventDayId === friday &&
        payload.reason === "Venue is unavailable",
    ),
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
  assert.equal(
    bookingRequest.eventDays[0].declineReason,
    "Venue is unavailable",
  );
  const outdated = (
    await read(
      await call(`/quotations/${sent.id}`, "GET", undefined, customerCookie),
      200,
    )
  ).quotation;
  assert.equal(outdated.status, "outdated");
  assert.equal(outdated.canRespond, false);
  const latest = await deliver(bookingId);
  assert.deepEqual(
    latest.days.map(({ eventDayId }) => eventDayId),
    [saturday],
  );

  const restored = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, {
      kind: "save_day",
      eventDayId: null,
      day: {
        date: "2099-01-01",
        startsAt: null,
        endsAt: null,
        guestCount: null,
        venueId: null,
        packageId: null,
        setup: null,
        notes: null,
      },
    }),
  );

  const replacement = restored.days.find(
    ({ date, status }) => date === "2099-01-01" && status === "requested",
  );

  assert.ok(replacement);
  await changeDay(bookingId, {
    kind: "remove_day",
    eventDayId: replacement.id,
  });

  const reason = "x".repeat(500);
  const closed = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, { ...action, eventDayId: saturday, reason }),
  );
  assert.equal(closed.terminalState, "declined");
  const { rows: notices } = await pool.query(
    `select n.*, o.name as organizer_name from notifications n
      join organizers o on o.id=n.organizer_id
      join notification_emails e on e.notification_id=n.id
      where n.payload->>'bookingRequestId'=$1 and n.type in ('event_day_declined','booking_status_updated')
      order by n.created_at`,
    [bookingId],
  );
  assert.deepEqual(
    notices.map(({ type }) => type),
    ["event_day_declined", "booking_status_updated"],
  );
  assert.equal(notices[0].payload.reason, "Venue is unavailable");
  assert.equal(notices[0].payload.date, "2099-01-01");
  assert.equal(notices[1].payload.status, "declined");
  assert.equal(notices[1].payload.reason, reason);
  const dayEmail = await buildNotificationEmail(db, notices[0]);
  assert.match(dayEmail!.text, /Venue is unavailable/);
  assert.match(dayEmail!.text, /January 1, 2099/);
  const manual = await fixture(true, "manual");
  const { listBookingRequestDailyCountsService } =
    await import("../src/services/booking-requests/list-booking-request-daily-counts.js");

  const countForFirst = async () => {
    const dailyCounts = await listBookingRequestDailyCountsService(
      db,
      adminId,
      "2099-01",
    );

    return (
      dailyCounts.find(({ preferredDate }) => preferredDate === "2099-01-01")
        ?.count ?? 0
    );
  };

  const activeBefore = await countForFirst();
  assert.ok(activeBefore > 0);
  await changeDay(manual.bookingId, { ...action, eventDayId: manual.friday });
  assert.equal(await countForFirst(), activeBefore - 1);
});

for (const scenario of [
  { label: "both times missing", startsAt: null, endsAt: null, last: false },
  {
    label: "only the start time",
    startsAt: "2099-01-01T08:00:00.000Z",
    endsAt: null,
    last: false,
  },
  {
    label: "only the end time",
    startsAt: null,
    endsAt: "2099-01-01T10:00:00.000Z",
    last: false,
  },
  {
    label: "both times missing on the last open day",
    startsAt: null,
    endsAt: null,
    last: true,
  },
]) {
  test(`a requested day can be declined with ${scenario.label}`, async () => {
    const { bookingId, friday, saturday } = await fixture();

    if (scenario.last)
      await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });

    await pool.query(
      "update event_days set starts_at=$2, ends_at=$3 where id=$1",
      [friday, scenario.startsAt, scenario.endsAt],
    );

    const reason = "The venue is unavailable";
    const result = inquiryWorkflowSchema.parse(
      await changeDay(bookingId, {
        kind: "decline_day",
        eventDayId: friday,
        reason,
      }),
    );

    const day = result.days.find(({ id }) => id === friday);

    assert.ok(day);
    assert.equal(day.status, "declined");
    assert.equal(day.declineReason, reason);
    assert.equal(day.startsAt, scenario.startsAt);
    assert.equal(day.endsAt, scenario.endsAt);
    assert.equal(result.terminalState, scenario.last ? "declined" : null);

    const { rows } = await pool.query(
      `select n.type, n.payload, e.notification_id is not null as email_queued
       from notifications n
       left join notification_emails e on e.notification_id=n.id
       where n.payload->>'bookingRequestId'=$1 and n.recipient_user_id=$2`,
      [bookingId, customerId],
    );

    assert.deepEqual(rows, [
      {
        type: scenario.last ? "booking_status_updated" : "event_day_declined",
        payload: scenario.last
          ? { bookingRequestId: bookingId, status: "declined", reason }
          : {
              bookingRequestId: bookingId,
              eventDayId: friday,
              date: day.date,
              reason,
            },
        email_queued: true,
      },
    ]);
  });
}

test("readiness blocks decisions and every material plan input clears a confirmed day", async () => {
  const { bookingId, friday } = await fixture();
  await pool.query("update event_days set starts_at=null where id=$1", [
    friday,
  ]);

  const before = await workflow(bookingId);
  assert.match(before.dayDecisions[0].blockedReason!, /Enter the start time/);
  const confirmDay = { kind: "confirm_day", eventDayId: friday } as const;
  await changeDay(bookingId, confirmDay, 409);

  const service = { serviceId, requestedHours: 6 };
  const plan: EventDayPlan = {
    date: "2099-01-01",
    startsAt: "2099-01-01T08:00:00Z",
    endsAt: "2099-01-01T10:00:00Z",
    guestCount: 25,
    venueId,
    packageId,
    setup: "Dinner",
    notes: null,
    services: [service],
  };
  const save = { kind: "save_day", eventDayId: friday, day: plan } as const;
  await changeDay(bookingId, save);
  const confirmed = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, confirmDay),
  );
  assert.ok(confirmed.dayDecisions[0].confirmedAt);
  assert.deepEqual(
    (await changeDay(bookingId, save)).dayDecisions,
    confirmed.dayDecisions,
  );

  // The API requires start time and date to agree. Isolate the date in the database trigger.
  await pool.query(
    "update event_days set event_date='2099-01-03' where id=$1",
    [friday],
  );
  assert.equal(
    (await workflow(bookingId)).dayDecisions[0].confirmedAt,
    null,
    "date",
  );

  const edits: Record<string, Partial<EventDayPlan>> = {
    start: { startsAt: "2099-01-01T08:30:00Z" },
    end: { endsAt: "2099-01-01T10:30:00Z" },
    guests: { guestCount: 26 },
    setup: { setup: "Ceremony" },
    venue: { venueId: null },
    package: { packageId: null },
    "service added": { services: [service, { serviceId: secondServiceId }] },
    "service removed": { services: [] },
    "service hours": { services: [{ ...service, requestedHours: 7 }] },
    "service pax": { services: [{ ...service, requestedPax: 10 }] },
    "service note": { services: [{ ...service, notes: "Quiet until dinner" }] },
    "day note": { notes: "Set up after lunch" },
  };

  for (const [field, edit] of Object.entries(edits)) {
    await changeDay(bookingId, save);
    const restored = await changeDay(bookingId, confirmDay);
    assert.ok(restored.dayDecisions[0].confirmedAt, field);
    const changed = await changeDay(bookingId, {
      ...save,
      day: { ...plan, ...edit },
    });
    assert.equal(changed.dayDecisions[0].confirmedAt, null, field);
  }

  await changeDay(bookingId, save);
  assert.equal((await workflow(bookingId)).dayDecisions[0].confirmedAt, null);
});

async function organizerMove(
  bookingId: string,
  eventDayId: string,
  date: string,
  services?: EventDayPlan["services"],
  choices?: Pick<EventDayPlan, "guestCount" | "packageAddons" | "venueMinutes">,
) {
  const previous = (await workflow(bookingId)).days.find(
    ({ id }) => id === eventDayId,
  );

  assert.ok(previous);

  const moved = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, {
      kind: "move_day",
      eventDayId,
      day: {
        date,
        startsAt: `${date}T08:00:00Z`,
        endsAt: `${date}T10:00:00Z`,
        guestCount: previous.guestCount,
        setup: previous.setup,
        notes: previous.notes,
        venueId: previous.venueId,
        packageId: previous.packageId,
        ...(services && { services }),
        ...choices,
      },
    }),
  );

  const replacement = moved.days.find(
    ({ id }) => id === eventDayId,
  )?.replacementEventDayId;

  assert.ok(replacement);

  return replacement;
}

for (const scenario of [
  "catalog price change",
  "two moves",
  "service swap",
  "approved reschedule",
] as const) {
  test(`a replacement day carries its agreed quote through ${scenario}`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });

    if (scenario === "service swap")
      await pool.query(
        "insert into event_days_services (event_day_id,service_id,added_by) values ($1,$2,'organizer')",
        [friday, secondServiceId],
      );

    if (scenario === "catalog price change") {
      await pool.query(
        "insert into event_days_package (event_day_id,package_id,added_by) values ($1,$2,'organizer')",
        [friday, packageId],
      );
      await pool.query(
        "insert into event_days_venue (event_day_id,venue_id,added_by) values ($1,$2,'organizer')",
        [friday, venueId],
      );
    }

    const original = await deliver(bookingId, friday, [5000, -1000]);
    await answer(original.id, "accepted");
    await confirm(bookingId, original.id);
    await pool.query(
      "update services set base_price_minor=700000 where id=$1",
      [serviceId],
    );

    try {
      if (scenario === "catalog price change") {
        await pool.query("update packages set price=3000 where id=$1", [
          packageId,
        ]);
        await pool.query(
          "update venues set fixed_price_pesos=1500 where id=$1",
          [venueId],
        );
      }

      let replacement: string;

      if (scenario === "approved reschedule") {
        const { request } = await read(
          await call(
            `/booking-requests/${bookingId}/days/${friday}/change-requests`,
            "POST",
            { kind: "reschedule", proposedDate: "2099-01-03" },
            customerCookie,
          ),
          201,
        );
        const { request: approved } = await read(
          await call(
            `/organizers/test-organizer/change-requests/${request.id}/decision`,
            "POST",
            { decision: "approve", availabilityConfirmed: true },
          ),
          200,
        );
        assert.equal(approved.status, "approved");
        replacement = approved.replacementDayId;
      } else {
        replacement = await organizerMove(
          bookingId,
          friday,
          "2099-01-03",
          scenario === "service swap"
            ? [{ serviceId, requestedHours: 6 }, { serviceId: thirdServiceId }]
            : undefined,
        );

        if (scenario === "two moves")
          replacement = await organizerMove(
            bookingId,
            replacement,
            "2099-01-04",
          );
      }

      const prep = await preparation(bookingId, replacement);

      const lines = new Map<string, number>();

      for (const { item } of prep.items) {
        const key = item.serviceId ?? item.type;
        lines.set(key, (lines.get(key) ?? 0) + (item.fixedPriceMinor ?? 0));
      }

      assert.equal(lines.get(serviceId), 600000);

      if (scenario === "catalog price change") {
        assert.equal(lines.get("package"), 200000);
        assert.equal(lines.get("venue"), 100000);
      }

      assert.equal(lines.get("fee"), 5000);
      assert.equal(lines.get("discount"), 1000);
      assert.equal(prep.agreedAmountMinor, original.totalAmountMinor);
      assert.equal(lines.has(secondServiceId), false);
      assert.equal(
        lines.get(thirdServiceId),
        scenario === "service swap" ? 75000 : undefined,
      );

      const {
        rows: [conversation],
      } = await pool.query(
        "select id from conversations where booking_request_id=$1",
        [bookingId],
      );
      const { getBookingDetailsService } =
        await import("../src/services/ai/get-my-booking-facts.js");
      const facts = await getBookingDetailsService({
        db,
        customerId,
        conversationId: conversation.id,
      });
      assert.equal(facts.status, "found");
      assert.deepEqual(
        facts.bookingRequest.eventDays.find(
          ({ status }) => status === "scheduled",
        )?.agreedQuotation,
        { version: 1, amountPesos: original.totalAmountMinor / 100 },
      );

      const quote = await deliver(bookingId);
      assert.equal(quote.version, 2);
      assert.equal(quote.canRespond, true);
      assert.deepEqual(
        quote.days.map(({ eventDayId }) => eventDayId),
        [replacement],
      );
      assert.equal(
        quote.totalAmountMinor,
        scenario === "service swap" ? 679000 : original.totalAmountMinor,
      );

      const { rows: before } = await pool.query(
        "select event_day_id from inquiry_event_briefs where booking_request_id=$1",
        [bookingId],
      );
      assert.deepEqual(before, [{ event_day_id: friday }]);
      await answer(quote.id, "accepted");
      const confirmed = await confirm(bookingId, quote.id);
      assert.equal(confirmed.confirmed?.quotation.id, quote.id);
      assert.equal(
        (await preparation(bookingId, replacement)).agreedAmountMinor,
        quote.totalAmountMinor,
      );
      const { rows: after } = await pool.query(
        `select b.event_day_id, s.booking_quotation_id from inquiry_event_briefs b
         join event_days_quotations s on s.id=b.quotation_id
         where b.booking_request_id=$1 order by b.confirmed_at`,
        [bookingId],
      );
      assert.deepEqual(after, [
        { event_day_id: friday, booking_quotation_id: original.id },
        { event_day_id: replacement, booking_quotation_id: quote.id },
      ]);
    } finally {
      if (scenario === "catalog price change") {
        await pool.query("update packages set price=2000 where id=$1", [
          packageId,
        ]);
        await pool.query(
          "update venues set fixed_price_pesos=1000 where id=$1",
          [venueId],
        );
      }

      await pool.query(
        "update services set base_price_minor=500000 where id=$1",
        [serviceId],
      );
    }
  });
}

test("a failed confirmation delivery rolls back every schedule and brief", async () => {
  const { bookingId } = await fixture();
  const quotation = await deliver(bookingId);
  await answer(quotation.id, "accepted");
  await pool.query(`
    CREATE FUNCTION reject_test_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Injected delivery failure'; END $$;
    CREATE TRIGGER reject_test_confirmation BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.inquiry_milestone = 'booking_confirmed')
      EXECUTE FUNCTION reject_test_confirmation();
  `);

  try {
    await confirm(bookingId, quotation.id, 500);
    const state = await workflow(bookingId);
    assert.ok(state.days.every(({ status }) => status === "requested"));
    const {
      rows: [effects],
    } = await pool.query(
      `
      select (select count(*)::int from inquiry_event_briefs where booking_request_id=$1::text::uuid) as briefs,
        (select count(*)::int from notifications where payload->>'bookingRequestId'=$1 and type='booking_confirmed') as notifications
    `,
      [bookingId],
    );
    assert.deepEqual(effects, { briefs: 0, notifications: 0 });
  } finally {
    await pool.query(
      "DROP TRIGGER reject_test_confirmation ON messages; DROP FUNCTION reject_test_confirmation()",
    );
  }

  assert.equal(
    (await confirm(bookingId, quotation.id)).confirmed?.quotation.id,
    quotation.id,
  );
});

async function storedQuotationStatus(id: string) {
  const {
    rows: [row],
  } = await pool.query("select status from booking_quotations where id=$1", [
    id,
  ]);

  return row.status;
}

async function addRequestedDay(bookingId: string) {
  return changeDay(bookingId, {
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
  });
}

for (const entryPoint of ["organizer", "customer"] as const) {
  test(`${entryPoint} closes every live day and clears requested-day decisions`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    const reason = "Plans changed";
    const quote = await deliver(bookingId);
    let requestedIds: string[] = [friday, saturday];

    if (entryPoint === "organizer") {
      await answer(quote.id, "accepted");
      await confirm(bookingId, quote.id);
      await changeDay(bookingId, {
        kind: "postpone_day",
        eventDayId: saturday,
      });
      const added = inquiryWorkflowSchema.parse(
        await addRequestedDay(bookingId),
      );

      const requestedDay = added.days.find(
        ({ status }) => status === "requested",
      )!;

      requestedIds = [requestedDay.id];
      await changeDay(bookingId, {
        kind: "confirm_day",
        eventDayId: requestedDay.id,
      });
      await changeDay(bookingId, { kind: "cancel_booking", reason });
    } else {
      await read(
        await call(
          `/booking-requests/${bookingId}/cancel`,
          "PATCH",
          { reason },
          customerCookie,
        ),
        200,
      );
    }

    const { rows } = await pool.query(
      "select id, status, decision_at, decision_by, decision_snapshot from event_days where booking_request_id=$1",
      [bookingId],
    );
    assert.equal(rows.length, entryPoint === "organizer" ? 3 : 2);
    assert.ok(rows.every(({ status }) => status === "cancelled"));

    for (const { id, decision_at, decision_by, decision_snapshot } of rows) {
      if (requestedIds.includes(id))
        assert.deepEqual(
          [decision_at, decision_by, decision_snapshot],
          [null, null, null],
        );
    }

    assert.equal(await storedQuotationStatus(quote.id), "outdated");
    const {
      rows: [briefs],
    } = await pool.query(
      "select count(*)::int as count from inquiry_event_briefs where event_day_id=$1",
      [friday],
    );
    assert.equal(briefs.count, entryPoint === "organizer" ? 1 : 0);
  });
}

test("restoring a requested day note cannot revive an accepted quotation", async () => {
  const { bookingId, friday } = await fixture();
  const quote = await deliver(bookingId);
  await answer(quote.id, "accepted");
  const plan: EventDayPlan = {
    date: "2099-01-01",
    startsAt: "2099-01-01T08:00:00Z",
    endsAt: "2099-01-01T10:00:00Z",
    guestCount: null,
    venueId: null,
    packageId: null,
    setup: null,
    notes: null,
    services: [{ serviceId, requestedHours: 6 }],
  };

  const save = (day: EventDayPlan) =>
    changeDay(bookingId, { kind: "save_day", eventDayId: friday, day });

  const before = await workflow(bookingId);
  assert.deepEqual((await save(plan)).dayDecisions, before.dayDecisions);
  assert.equal(await storedQuotationStatus(quote.id), "sent");

  await save({ ...plan, notes: "Loading dock closes at 5" });
  const afterFirstEdit = await storedQuotationStatus(quote.id);
  await save(plan);
  await changeDay(bookingId, { kind: "confirm_day", eventDayId: friday });
  await confirm(bookingId, quote.id, 409);
  assert.equal(afterFirstEdit, "outdated");
});

for (const state of ["sent", "accepted", "confirmed"] as const) {
  test(`adding a requested day outdates a ${state} quotation and retains confirmed prices`, async () => {
    const { bookingId, friday } = await fixture();
    const quote = await deliver(bookingId);

    if (state !== "sent") await answer(quote.id, "accepted");

    if (state === "confirmed") await confirm(bookingId, quote.id);

    await addRequestedDay(bookingId);

    assert.equal(await storedQuotationStatus(quote.id), "outdated");
    assert.equal(
      (await preparation(bookingId, friday)).agreedAmountMinor,
      state === "confirmed" ? 600_000 : null,
    );
  });
}

test("OpenAPI identifies preparation as a day section of the whole-booking quotation", async () => {
  const spec = await read(await app.request("/openapi.json"), 200);
  assert.equal(
    spec.paths["/v1/organizer-operations/inquiries/{id}/quotations/prepare"].get
      .responses[200].description,
    "Day section preparation for the whole-booking quotation",
  );
});

for (const edit of ["times", "date"] as const) {
  test(`customer changing a requested day's ${edit} outdates its quotation`, async () => {
    const { bookingId, friday } = await fixture();
    const quote = await deliver(bookingId);
    await answer(quote.id, "accepted");
    const bookingPath = `/booking-requests/${bookingId}`;

    const revision = async () =>
      (
        await read(
          await call(bookingPath, "GET", undefined, customerCookie),
          200,
        )
      ).bookingRequest.updatedAt;

    if (edit === "times") {
      const path = `${bookingPath}/requested-days/${friday}/times`;
      const current = {
        startsAt: "2099-01-01T08:00:00Z",
        endsAt: "2099-01-01T10:00:00Z",
      };
      await read(
        await call(
          path,
          "PATCH",
          { ...current, expectedUpdatedAt: await revision() },
          customerCookie,
        ),
        200,
      );
      assert.equal(await storedQuotationStatus(quote.id), "sent");
      await read(
        await call(
          path,
          "PATCH",
          {
            ...current,
            endsAt: "2099-01-01T11:00:00Z",
            expectedUpdatedAt: await revision(),
          },
          customerCookie,
        ),
        200,
      );
    } else {
      await read(
        await call(
          `${bookingPath}/days/${friday}/requested-change`,
          "POST",
          {
            kind: "reschedule",
            proposedDate: "2099-01-03",
            expectedUpdatedAt: await revision(),
          },
          customerCookie,
        ),
        200,
      );
    }

    assert.equal(await storedQuotationStatus(quote.id), "outdated");
    assert.equal(
      (await workflow(bookingId)).dayDecisions.find(
        ({ eventDayId }) => eventDayId === friday,
      )?.confirmedAt,
      null,
    );
  });
}

test("editing a selected private package outdates the quote and preserves the no-op save", async () => {
  const { bookingId, friday } = await fixture();
  const path = `${inquiryPath(bookingId)}/custom-package`;
  const content = {
    eventDayId: friday,
    name: "Private reception",
    price: { kind: "fixed", currency: "PHP", amountMinor: 10_000 },
    maxGuests: 50,
  };
  const { package: pkg } = await read(
    await call(path, "POST", {
      ...content,
      expectedBookingUpdatedAt: (await workflow(bookingId)).bookingRevision,
    }),
    200,
  );
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: {
      date: "2099-01-01",
      startsAt: "2099-01-01T08:00:00Z",
      endsAt: "2099-01-01T10:00:00Z",
      guestCount: null,
      venueId: null,
      packageId: pkg.id,
      setup: null,
      notes: null,
      services: [{ serviceId, requestedHours: 6 }],
    },
  });
  const quote = await deliver(bookingId);

  const save = async (maxGuests: number, expectedUpdatedAt: string) =>
    read(
      await call(path, "PATCH", {
        ...content,
        maxGuests,
        expectedUpdatedAt,
        expectedBookingUpdatedAt: (await workflow(bookingId)).bookingRevision,
      }),
      200,
    );

  const noOp = await save(50, pkg.updatedAt);
  const { quotation } = await read(
    await call(`/quotations/${quote.id}`, "GET", undefined, customerCookie),
    200,
  );
  assert.equal(quotation.status, "sent");
  assert.equal(quotation.canRespond, true);
  assert.equal(noOp.package.updatedAt, pkg.updatedAt);
  await save(60, noOp.package.updatedAt);
  assert.equal(await storedQuotationStatus(quote.id), "outdated");
  assert.equal((await workflow(bookingId)).dayDecisions[0].confirmedAt, null);
});

test("saved add-on and venue time changes invalidate day confirmation and create quotation reviews", async () => {
  const { bookingId, friday } = await fixture();
  const venue = (
    await pool.query(
      "insert into venues (organizer_id, name, slug, included_minutes, fixed_price_pesos, published_at) values ($1, 'Review venue', 'choices-review', 300, 1000, now()) returning id",
      [testOrganizerId],
    )
  ).rows[0].id;
  const pkg = (
    await pool.query(
      "insert into packages (organizer_id, name, slug, max_guests, price, addons) values ($1, 'Review package', 'choices-review', 50, 1000, $2) returning id",
      [
        testOrganizerId,
        JSON.stringify([
          { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 100000 },
          {
            id: "guest",
            label: "Extra guest",
            unit: "guest",
            priceMinor: 5000,
          },
        ]),
      ],
    )
  ).rows[0].id;
  const plan: EventDayPlan = {
    date: "2099-01-01",
    startsAt: "2099-01-01T08:00:00Z",
    endsAt: "2099-01-01T10:00:00Z",
    guestCount: 65,
    packageId: pkg,
    venueId: venue,
    setup: null,
    notes: null,
  };
  const addOns = [{ addonId: "hour", quantity: 2 }];
  const save = { kind: "save_day", eventDayId: friday, day: plan } as const;
  const confirmDay = { kind: "confirm_day", eventDayId: friday } as const;
  const incomplete = await changeDay(bookingId, {
    ...save,
    day: { ...plan, endsAt: null },
  });
  assert.equal(incomplete.days[0].endsAt, null);
  assert.match(incomplete.dayDecisions[0].blockedReason, /end time/);
  await changeDay(bookingId, confirmDay, 409);
  await changeDay(bookingId, {
    ...save,
    day: { ...plan, packageAddons: addOns, venueMinutes: 420 },
  });
  const quote = await deliver(bookingId);
  const unchanged = await changeDay(bookingId, save);
  assert.ok(unchanged.dayDecisions[0].confirmedAt);
  assert.equal(unchanged.days[0].packageAddons[0].quantity, 2);
  assert.equal(unchanged.days[0].venueExcessMinutes, 120);
  assert.equal(unchanged.days[0].endsAt, "2099-01-01T10:00:00.000Z");
  const changedAddOns = await changeDay(bookingId, {
    ...save,
    day: { ...plan, packageAddons: [{ addonId: "hour", quantity: 3 }] },
  });
  assert.equal(changedAddOns.dayDecisions[0].confirmedAt, null);
  assert.equal(changedAddOns.days[0].packageAddons[0].quantity, 3);
  assert.equal(changedAddOns.days[0].venueExcessMinutes, 120);
  await changeDay(bookingId, confirmDay);
  const changedVenue = await changeDay(bookingId, {
    ...save,
    day: { ...plan, venueMinutes: 480 },
  });
  assert.equal(changedVenue.dayDecisions[0].confirmedAt, null);
  assert.equal(changedVenue.days[0].packageAddons[0].quantity, 3);
  assert.equal(changedVenue.days[0].venueExcessMinutes, 180);

  const { rows: reviews } = await pool.query(
    `select change_type,
        previous_snapshot->'packageAddons' as previous_addons, current_snapshot->'packageAddons' as current_addons,
        previous_snapshot->'excessMinutes' as previous_excess, current_snapshot->'excessMinutes' as current_excess
     from event_days_quotation_reviews where quotation_id=$1 order by change_type`,
    [quote.days.find(({ eventDayId }) => eventDayId === friday)!.id],
  );

  const byType = new Map(reviews.map((review) => [review.change_type, review]));

  assert.equal(byType.size, 2);
  assert.deepEqual(byType.get("package").previous_addons, addOns);
  assert.deepEqual(byType.get("package").current_addons, [
    { addonId: "hour", quantity: 3 },
  ]);
  assert.equal(byType.get("venue").previous_excess, 120);
  assert.equal(byType.get("venue").current_excess, 180);
});

test("migration preserves a sent single-line quote and a move never adds its bundled extras again", async () => {
  const { bookingId, dayId, quoteId, lineId } = legacy;
  const {
    rows: [line],
  } = await pool.query(
    "select fixed_price_minor,part,addon_id,quantity::float,unit_price_minor from event_days_quotations_items where id=$1",
    [lineId],
  );
  assert.deepEqual(line, {
    fixed_price_minor: "150000",
    part: "base",
    addon_id: null,
    quantity: 1,
    unit_price_minor: "150000",
  });
  await assert.rejects(
    pool.query(
      "update event_days_quotations_items set quantity=2 where id=$1",
      [lineId],
    ),
    /Only drafts can change quotation items/,
  );
  await answer(quoteId, "accepted");
  await confirm(bookingId, quoteId);
  const moved = await organizerMove(bookingId, dayId, "2099-01-03");
  const prep = await preparation(bookingId, moved);
  assert.deepEqual(
    prep.items.map(({ item }) => [item.type, item.part, item.fixedPriceMinor]),
    [["package", "base", 150000]],
  );
});

for (const scenario of [
  "unchanged",
  "changed",
  "overtime quantity changed",
  "overtime removed",
] as const) {
  test(`a replacement day retains eligible agreed extras when choices are ${scenario}`, async () => {
    const { bookingId, friday, saturday } = await fixture();
    await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
    const pkg = randomUUID();
    const venue = randomUUID();
    const hour = randomUUID();
    const album = randomUUID();
    const newItem = randomUUID();
    const removed = randomUUID();
    const addons = [
      { id: hour, label: "Extra hour", unit: "hour", priceMinor: 10000 },
      { id: album, label: "Album", unit: "item", priceMinor: 20000 },
      { id: removed, label: "Print", unit: "item", priceMinor: 30000 },
      { id: newItem, label: "Guestbook", unit: "item", priceMinor: 40000 },
      { id: randomUUID(), label: "Guest", unit: "guest", priceMinor: 5000 },
    ];
    const choices = [
      { addonId: hour, quantity: 2 },
      { addonId: album, quantity: 1 },
      { addonId: removed, quantity: 1 },
    ];
    await pool.query(
      "insert into packages (id,organizer_id,name,slug,max_guests,price,addons) values ($1,$2,$4,$1::uuid::text,50,1000,$3)",
      [pkg, testOrganizerId, JSON.stringify(addons), `Bundle for ${scenario}`],
    );
    await pool.query(
      "insert into venues (id,organizer_id,name,slug,included_minutes,fixed_price_pesos,overtime_rate_minor,published_at) values ($1,$2,$3,$1::uuid::text,120,500,25000,now())",
      [venue, testOrganizerId, `Venue for ${scenario}`],
    );
    await pool.query("update event_days set guest_count=55 where id=$1", [
      friday,
    ]);
    await pool.query(
      "insert into event_days_package (event_day_id,package_id,added_by,addon_quantities) values ($1,$2,'customer',$3)",
      [friday, pkg, JSON.stringify(choices)],
    );
    await pool.query(
      "insert into event_days_venue (event_day_id,venue_id,added_by,excess_minutes) values ($1,$2,'customer',90)",
      [friday, venue],
    );

    const original = await deliver(bookingId, undefined, [], (items) =>
      items
        .filter((item) => scenario !== "unchanged" || item.addonId !== hour)
        .map((item) =>
          item.part === "overtime"
            ? {
                ...item,
                quantity: 3,
                unitPriceMinor: 17000,
                fixedPriceMinor: 51000,
              }
            : item,
        ),
    );

    await answer(original.id, "accepted");
    await confirm(bookingId, original.id);

    await pool.query("update packages set price=2000,addons=$2 where id=$1", [
      pkg,
      JSON.stringify(
        addons.map((addon) => ({ ...addon, priceMinor: addon.priceMinor * 2 })),
      ),
    ]);
    await pool.query(
      "update venues set fixed_price_pesos=1000,overtime_rate_minor=50000 where id=$1",
      [venue],
    );

    const moved = await organizerMove(
      bookingId,
      friday,
      "2099-01-03",
      undefined,
      {
        guestCount: scenario === "changed" ? 56 : 55,
        packageAddons:
          scenario === "changed"
            ? [
                { addonId: hour, quantity: 3 },
                choices[1],
                { addonId: newItem, quantity: 1 },
              ]
            : [...choices].reverse(),
        venueMinutes: {
          unchanged: 210,
          changed: 220,
          "overtime quantity changed": 250,
          "overtime removed": 120,
        }[scenario],
      },
    );
    const prep = await preparation(bookingId, moved);

    const amounts = (items: QuotationItemInput[]) =>
      new Map(
        items.map((item) => [
          `${item.type}:${item.part}:${item.addonId ?? ""}`,
          [item.quantity, item.unitPriceMinor, item.fixedPriceMinor],
        ]),
      );

    const actual = amounts(prep.items.map(({ item }) => item));

    const expected = amounts(original.days[0].items);

    if (scenario === "changed") {
      expected.set("package:guests:", [6, 10000, 60000]);
      expected.set(`package:hours:${hour}`, [3, 20000, 60000]);
      expected.delete(`package:item:${removed}`);
      expected.set(`package:item:${newItem}`, [1, 80000, 80000]);
    } else if (scenario === "overtime quantity changed") {
      expected.set("venue:overtime:", [3, 50000, 150000]);
    } else if (scenario === "overtime removed") {
      expected.delete("venue:overtime:");
    }

    assert.deepEqual(actual, expected);
    assert.equal(prep.items.length, expected.size);
  });
}

test("the first quote prices a fixed service when the day exceeds its capacity", async () => {
  const { bookingId, friday } = await fixture();
  const cappedService = randomUUID();
  await pool.query(
    "insert into services (id,organizer_id,slug,name,description,pricing_mode,base_price_minor,maximum_pax) values ($1,$2,$1::uuid::text,'Capped fixed service','A fixed service','fixed',100000,120)",
    [cappedService, testOrganizerId],
  );
  await pool.query("update event_days set guest_count=150 where id=$1", [
    friday,
  ]);
  await pool.query("delete from event_days_services where event_day_id=$1", [
    friday,
  ]);
  await pool.query(
    "insert into event_days_services (event_day_id,service_id,added_by) values ($1,$2,'customer')",
    [friday, cappedService],
  );
  const prepared = await preparation(bookingId, friday);
  const estimate = priceBookingDay({
    guestCount: 150,
    package: null,
    packageAddons: [],
    venue: null,
    services: [
      {
        id: cappedService,
        name: "Capped fixed service",
        pricingMode: "fixed",
        basePriceMinor: 100000,
        maximumPax: 120,
        maximumMinutes: null,
        includedPax: null,
        includedMinutes: null,
        extraPaxRateMinor: null,
        extraHourRateMinor: null,
      },
    ],
  });
  assert.equal(estimate.totalMinor, prepared.items[0]?.amountMinor);
  assert.deepEqual(prepared.blockers, []);
  assert.equal(prepared.items[0]?.amountMinor, 100000);
  const sent = await deliver(bookingId);
  assert.equal(
    sent.days.find(({ eventDayId }) => eventDayId === friday)?.totalAmountMinor,
    100000,
  );
});

test("an old writer can insert a base line and the new API reads, revises and sends it", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
  await pool.query("delete from event_days_services where event_day_id=$1", [
    friday,
  ]);
  await pool.query(
    "insert into event_days_venue (event_day_id,venue_id,added_by) values ($1,$2,'customer')",
    [friday, venueId],
  );
  const headerId = randomUUID();
  const sectionId = randomUUID();
  const lineId = randomUUID();
  await pool.query(
    "insert into booking_quotations (id,booking_request_id,version,created_by) values ($1,$2,1,$3)",
    [headerId, bookingId, adminId],
  );
  await pool.query(
    "insert into event_days_quotations (id,booking_quotation_id,event_day_id,day_snapshot) values ($1,$2,$3,'{}')",
    [sectionId, headerId, friday],
  );
  await pool.query(
    "insert into event_days_quotations_items (id,quotation_id,item_type,venue_id,name,fixed_price_minor,sort_order) values ($1,$2,'venue',$3,'Hall',100000,0)",
    [lineId, sectionId, venueId],
  );
  const draft = (await preparation(bookingId, friday)).draft;
  assert.equal(draft?.items[0]?.part, "base");
  assert.equal(draft?.items[0]?.unitPriceMinor, 100000);

  const sent = await deliver(bookingId, friday, [5000], (items) =>
    items.map((item) => ({ ...item, id: lineId })),
  );

  assert.equal(sent.totalAmountMinor, 105000);
  assert.deepEqual(
    sent.days[0]?.items.map(({ type, part }) => [type, part]),
    [
      ["venue", "base"],
      ["fee", null],
    ],
  );
});

test("a date-only move keeps a charged legacy package venue", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
  const pkg = randomUUID();
  await pool.query(
    "insert into packages (id,organizer_id,slug,name,max_guests,price,venue_id) values ($1,$2,$1::uuid::text,'Legacy venue package',50,1000,$3)",
    [pkg, testOrganizerId, venueId],
  );
  await pool.query(
    "insert into event_days_package (event_day_id,package_id,added_by) values ($1,$2,'customer')",
    [friday, pkg],
  );
  await pool.query(
    "insert into event_days_venue (event_day_id,venue_id,added_by) values ($1,$2,'customer')",
    [friday, venueId],
  );

  // Send while the venue is treated as separate, then reproduce the legacy
  // shape with the package's own venue already charged in the agreed quote.
  await pool.query("update packages set venue_id=null where id=$1", [pkg]);
  const sent = await deliver(bookingId);
  await answer(sent.id, "accepted");
  await confirm(bookingId, sent.id);
  await pool.query("update packages set venue_id=$2 where id=$1", [
    pkg,
    venueId,
  ]);
  const moved = await organizerMove(bookingId, friday, "2099-01-03");
  const prepared = await preparation(bookingId, moved);

  assert.deepEqual(
    prepared.items.map(({ item }) => [
      item.type,
      item.name,
      item.fixedPriceMinor,
    ]),
    sent.days[0]?.items.map((item) => [
      item.type,
      item.name,
      item.fixedPriceMinor,
    ]),
  );
  assert.equal(
    prepared.items.reduce(
      (total, { amountMinor }) => total + (amountMinor ?? 0),
      0,
    ),
    sent.totalAmountMinor,
  );
});

test("removed package add-ons remain saved, appear as a notice and can be cleared", async () => {
  const { bookingId, friday } = await fixture();
  const missing = randomUUID();
  const choices = [{ addonId: missing, quantity: 2 }];
  await pool.query(
    "insert into event_days_package (event_day_id,package_id,added_by,addon_quantities) values ($1,$2,'customer',$3)",
    [friday, packageId, JSON.stringify(choices)],
  );

  const readChoices = async () =>
    (
      await pool.query(
        "select addon_quantities from event_days_package where event_day_id=$1",
        [friday],
      )
    ).rows[0]?.addon_quantities;

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday);

  assert.equal(day?.unavailablePackageAddonCount, 1);
  const prepared = await preparation(bookingId, friday);
  assert.equal(prepared.unavailablePackageAddonCount, 1);
  assert.deepEqual(prepared.blockers, []);
  assert.ok(!prepared.items.some(({ item }) => item.addonId === missing));

  const plan = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: "Keep the selection",
    packageId: day.packageId,
    venueId: day.venueId,
  };
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: plan,
  });
  assert.deepEqual(await readChoices(), choices);
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: { ...plan, packageAddons: [] },
  });
  assert.deepEqual(await readChoices(), []);
  assert.equal(
    (await preparation(bookingId, friday)).unavailablePackageAddonCount,
    0,
  );
});

test("an add-on changed to per guest still shows as an unavailable choice", async () => {
  const { bookingId, friday } = await fixture();
  const pkg = randomUUID();
  const addon = { id: randomUUID(), label: "Souvenirs", priceMinor: 5000 };
  await pool.query(
    "insert into packages (id,organizer_id,slug,name,max_guests,price,addons) values ($1,$2,$1::uuid::text,'Changed add-on',500,1000,$3)",
    [pkg, testOrganizerId, JSON.stringify([{ ...addon, unit: "item" }])],
  );
  await pool.query(
    "insert into event_days_package (event_day_id,package_id,added_by,addon_quantities) values ($1,$2,'customer',$3)",
    [friday, pkg, JSON.stringify([{ addonId: addon.id, quantity: 2 }])],
  );
  assert.equal(
    (await preparation(bookingId, friday)).unavailablePackageAddonCount,
    0,
  );

  await pool.query("update packages set addons=$2 where id=$1", [
    pkg,
    JSON.stringify([{ ...addon, unit: "guest" }]),
  ]);

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday);

  assert.equal(day?.unavailablePackageAddonCount, 1);
  assert.equal(
    (await preparation(bookingId, friday)).unavailablePackageAddonCount,
    1,
  );
});

test("a guest change above a service's limit keeps its extras unchanged", async () => {
  const { bookingId, saturday } = await fixture();
  const service = randomUUID();
  await pool.query(
    `insert into services (id,organizer_id,slug,name,description,pricing_mode,base_price_minor,included_pax,extra_pax_rate_minor,maximum_pax)
     values ($1,$2,$1::uuid::text,'Capped buffet','A capped buffet','base_excess',100000,50,1000,120)`,
    [service, testOrganizerId],
  );
  await pool.query("update event_days set guest_count=150 where id=$1", [
    saturday,
  ]);
  await pool.query(
    "insert into event_days_services (event_day_id,service_id,added_by) values ($1,$2,'customer')",
    [saturday, service],
  );
  await deliver(bookingId);

  const key = `service:${service}:guests:`;

  const unchangedKeys = async (guests: number) => {
    await pool.query("update event_days set guest_count=$2 where id=$1", [
      saturday,
      guests,
    ]);

    return (await preparation(bookingId, saturday)).unchangedExtraKeys ?? [];
  };

  assert.ok((await unchangedKeys(160)).includes(key));
  assert.ok(!(await unchangedKeys(110)).includes(key));
});

test("preparation identifies which sent extras have the same saved choices per day", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const pkg = randomUUID();
  const guestAddon = {
    id: randomUUID(),
    label: "Additional guests",
    unit: "guest",
    priceMinor: 10000,
  };
  const hourAddon = {
    id: randomUUID(),
    label: "Additional hours",
    unit: "hour",
    priceMinor: 20000,
  };
  await pool.query(
    "insert into packages (id,organizer_id,slug,name,max_guests,price,addons) values ($1,$2,$1::uuid::text,'Revision package',50,1000,$3)",
    [pkg, testOrganizerId, JSON.stringify([guestAddon, hourAddon])],
  );
  await pool.query("update event_days set guest_count=52 where id=$1", [
    saturday,
  ]);
  await pool.query(
    "insert into event_days_package (event_day_id,package_id,added_by,addon_quantities) values ($1,$2,'customer',$3)",
    [saturday, pkg, JSON.stringify([{ addonId: hourAddon.id, quantity: 1 }])],
  );

  const sent = await deliver(bookingId, undefined, [], (items, dayId) =>
    dayId !== saturday
      ? items
      : items
          .filter(({ addonId }) => addonId !== hourAddon.id)
          .map((item) =>
            item.type === "package" && item.part === "guests"
              ? {
                  ...item,
                  quantity: 1,
                  unitPriceMinor: 15000,
                  fixedPriceMinor: 15000,
                }
              : item,
          ),
  );

  const second = sent.days.find(({ eventDayId }) => eventDayId === saturday)!;

  const guestKey = `package:${pkg}:guests:`;
  const hourKey = `package:${pkg}:hours:${hourAddon.id}`;
  const prepared = await preparation(bookingId, saturday);
  assert.deepEqual(prepared.unchangedExtraKeys, [guestKey, hourKey]);
  assert.ok(!second.items.some(({ addonId }) => addonId === hourAddon.id));

  const revised = await deliver(bookingId, friday, [1234], (items, dayId) =>
    dayId === saturday
      ? second.items.map(({ amountMinor: _amountMinor, ...item }) => item)
      : items,
  );

  const revisedSecond = revised.days.find(
    ({ eventDayId }) => eventDayId === saturday,
  )!;

  assert.deepEqual(
    revisedSecond.items.map(({ amountMinor }) => amountMinor),
    second.items.map(({ amountMinor }) => amountMinor),
  );
  assert.equal(revisedSecond.totalAmountMinor, second.totalAmountMinor);

  const day = (await workflow(bookingId)).days.find(
    ({ id }) => id === saturday,
  )!;

  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: saturday,
    day: {
      date: day.date,
      startsAt: day.startsAt,
      endsAt: day.endsAt,
      guestCount: 53,
      setup: day.setup,
      notes: day.notes,
      packageId: day.packageId,
      venueId: day.venueId,
    },
  });
  const changed = await preparation(bookingId, saturday);
  assert.deepEqual(changed.unchangedExtraKeys, [hourKey]);
  assert.equal(
    changed.items.find(
      ({ item }) => item.type === "package" && item.part === "guests",
    )?.item.quantity,
    3,
  );
});

test("migration keeps valid Planning decisions and saved reviewed drafts with a package and venue", async () => {
  const { matchesBookingPlan } =
    await import("../src/services/quotations/booking-quotation.js");

  for (const {
    status,
    bookingId,
    dayId,
    quoteId,
    updatedAt,
    snapshot,
  } of migratedFixtures) {
    const state = await workflow(bookingId);

    const decision = state.dayDecisions.find(
      ({ eventDayId }) => eventDayId === dayId,
    );

    const {
      rows: [row],
    } = await pool.query(
      "select updated_at::text,decision_snapshot from event_days where id=$1",
      [dayId],
    );
    assert.equal(row.updated_at, updatedAt);

    if (status === "stale") {
      assert.equal(decision?.confirmedAt, null);
      assert.deepEqual(row.decision_snapshot, snapshot);
      assert.equal(
        await matchesBookingPlan(db, bookingId, quoteId, false),
        false,
      );
      continue;
    }

    assert.ok(decision?.confirmedAt, status);
    assert.notDeepEqual(row.decision_snapshot, snapshot);

    if (status === "draft" || status === "unreviewed") {
      const prepared = await preparation(bookingId, dayId);
      let draft = prepared.draft;
      const amount = status === "draft" ? 300000 : 900000;
      assert.ok(draft);
      assert.equal(Boolean(draft.reviewedAt), status === "draft");
      assert.equal(
        draft.items.reduce(
          (total, { fixedPriceMinor }) => total + (fixedPriceMinor ?? 0),
          0,
        ),
        amount,
      );

      if (status === "unreviewed") {
        const result = await read(
          await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
            eventDayId: dayId,
            expectedScopeRevision: prepared.expectedScopeRevision,
            expectedPricingRevision: prepared.expectedPricingRevision,
            expectedDayUpdatedAt: prepared.expectedDayUpdatedAt,
            expectedDraftRevision: draft.revision,
            currentOffer: null,
            reviewed: true,
            terms: "Retain the bundled price",
            revisionReason: null,
            items: draft.items,
          }),
          200,
        );
        draft = result.draft;
        assert.ok(draft?.reviewedAt);
      }

      const sent = await read(
        await call(`${inquiryPath(bookingId)}/quotations/send`, "POST", {
          requestId: randomUUID(),
          days: [
            {
              eventDayId: dayId,
              expectedDraftRevision: draft.revision,
              expectedPendingReviewIds: [],
            },
          ],
          terms: null,
          expiryDays: null,
          downPayment: null,
        }),
        200,
      );
      assert.equal(sent.quotation.totalAmountMinor, amount);
    }

    if (status !== "accepted") {
      assert.equal(
        await matchesBookingPlan(db, bookingId, quoteId, false),
        true,
      );
      await answer(quoteId, "accepted");
    }

    assert.equal(await matchesBookingPlan(db, bookingId, quoteId, true), true);
    await confirm(bookingId, quoteId);
  }
});

test("private package decision scope changes when included service terms change", async () => {
  const { bookingId, friday } = await fixture(false);
  const id = randomUUID();
  await pool.query(
    "insert into packages (id, organizer_id, slug, name, price, max_guests, package_type, custom_for_booking_request_id, published_at) values ($1,$2,$3,'Private',1000,50,'custom',$4,null)",
    [id, testOrganizerId, `private-${id}`, bookingId],
  );
  await pool.query(
    "insert into event_days_package (event_day_id, package_id, added_by) values ($1,$2,'organizer')",
    [friday, id],
  );
  await pool.query(
    "insert into package_services (organizer_id,package_id,service_id,included_minutes,allow_extra_hours) values ($1,$2,$3,120,true)",
    [testOrganizerId, id, serviceId],
  );
  const before = (
    await pool.query("select public.event_day_decision_scope($1) as scope", [
      friday,
    ])
  ).rows[0].scope;
  await pool.query(
    "update package_services set included_minutes=180 where package_id=$1 and service_id=$2",
    [id, serviceId],
  );
  const after = (
    await pool.query("select public.event_day_decision_scope($1) as scope", [
      friday,
    ])
  ).rows[0].scope;
  assert.notDeepEqual(after, before);
});

test("package loader and organizer catalog read included service rows", async () => {
  const { loadPackageServices } =
    await import("../src/data/packages/load-package-services.js");
  const { packageDto } =
    await import("../src/services/packages/package-response.js");
  const { listOrganizerCatalog } =
    await import("../src/services/venues/organizer-catalog.js");
  await pool.query(
    "insert into package_services (organizer_id,package_id,service_id,included_minutes,allow_extra_hours,sort_order) values ($1,$2,$3,180,true,2),($1,$2,$4,null,false,1)",
    [testOrganizerId, packageId, serviceId, secondServiceId],
  );
  try {
    const rows = await loadPackageServices(db, [packageId]);
    assert.deepEqual(
      rows.map((row) => row.service_id),
      [secondServiceId, serviceId],
    );
    const pkg = await db
      .selectFrom("packages")
      .selectAll()
      .where("id", "=", packageId)
      .executeTakeFirstOrThrow();
    const dto = await packageDto(db, pkg, { resolveReferences: true });
    assert.deepEqual(
      dto.services.map((row) => row.serviceId),
      [secondServiceId, serviceId],
    );
    assert.equal(dto.services[1]?.includedMinutes, 180);
    const service = rows[1]!;
    assert.deepEqual(dto.services[1]?.standalone, {
      pricingMode: service.pricing_mode,
      rateUnit: service.rate_unit,
      basePriceMinor: Number(service.base_price_minor),
      includedPax: service.service_included_pax,
      includedMinutes: service.service_included_minutes,
      extraPaxRateMinor:
        service.service_extra_pax_rate_minor === null
          ? null
          : Number(service.service_extra_pax_rate_minor),
      extraHourRateMinor:
        service.service_extra_hour_rate_minor === null
          ? null
          : Number(service.service_extra_hour_rate_minor),
      maximumPax: service.maximum_pax,
      maximumMinutes: service.maximum_minutes,
      minimumPax: service.minimum_pax,
    });
    assert.deepEqual(
      (await listOrganizerCatalog(db, testOrganizerId, true)).find(
        (row) => row.id === packageId,
      )?.includedServiceIds,
      [secondServiceId, serviceId],
    );
  } finally {
    await pool.query("delete from package_services where package_id=$1", [
      packageId,
    ]);
  }
});
