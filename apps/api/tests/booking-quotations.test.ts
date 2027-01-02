import {
  insertServiceFixture,
  insertVenueFixture,
  insertPackageFixture,
  insertDayPackageFixture,
  insertQuoteItemFixture,
  insertDayVenueFixture,
  insertDayServiceFixture,
  reviseServiceFixture,
  revisePackageFixture,
  reviseVenueFixture,
  insertPackageServiceFixture,
} from "./helpers/catalog-versions.js";
import { currentCatalog } from "../src/data/catalog/catalog-version.js";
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
  type SendQuotationInput,
} from "@event-management/contracts/quotations";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import { resolvePackageServiceTerms } from "@event-management/contracts/catalog-service-terms";
import { loadPackageServices } from "../src/data/packages/load-package-services.js";
import { readBookingDayCatalog } from "../src/data/booking-requests/read-booking-draft-catalog.js";
import { packageServiceCard } from "../src/services/packages/package-service-card.js";
import { resolvePackageDetails } from "../src/services/packages/package-response.js";
import { resolveCustomerDay } from "../src/services/booking-requests/resolve-customer-day.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { buildNotificationEmail } from "../src/services/notifications/build-notification-email.js";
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

  const migrations = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const migration of migrations)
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
  secondServiceId = randomUUID();
  thirdServiceId = randomUUID();
  venueId = randomUUID();
  packageId = randomUUID();
  await Promise.all([
    insertServiceFixture(db, {
      id: secondServiceId,
      organizer_id: testOrganizerId,
      slug: "sound",
      name: "Sound",
      description: "Audio",
      pricing_mode: "fixed",
      base_price_minor: 50000,
      published_at: new Date(),
    }),
    insertServiceFixture(db, {
      id: thirdServiceId,
      organizer_id: testOrganizerId,
      slug: "lighting",
      name: "Lighting",
      description: "Lights",
      pricing_mode: "fixed",
      base_price_minor: 75000,
      published_at: new Date(),
    }),
  ]);
  await insertVenueFixture(db, {
    id: venueId,
    organizer_id: testOrganizerId,
    slug: "hall",
    name: "Hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  });
  await insertPackageFixture(db, {
    id: packageId,
    organizer_id: testOrganizerId,
    slug: "package",
    name: "Reception",
    price: 2000,
    max_guests: 60,
    published_at: new Date(),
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

  await recordSubmissionAudit(pool, bookingId, source);

  return { bookingId, friday, saturday };
}

test("venue details participate in quote scope without changing pinned prices", async () => {
  const { bookingId, friday } = await fixture();
  const { dailyBasis } = await import("../src/services/quotations/daily-quotation.js");
  const before = (await dailyBasis(db, bookingId, friday))!;
  const prepared = await preparation(bookingId, friday);

  await pool.query(
    `update event_days set venue_kind='customer_provided', customer_venue_name='Hotel',
       customer_venue_address='Main Street', customer_venue_instructions='Use side door'
     where id=$1`,
    [friday],
  );
  const hotel = (await dailyBasis(db, bookingId, friday))!;
  assert.notEqual(hotel.scopeRevision, before.scopeRevision);
  assert.equal(hotel.pricingRevision, before.pricingRevision);
  await read(await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
    eventDayId: friday,
    expectedScopeRevision: prepared.expectedScopeRevision,
    expectedPricingRevision: prepared.expectedPricingRevision,
    expectedDayUpdatedAt: prepared.expectedDayUpdatedAt,
    currentOffer: prepared.currentOffer,
    expectedDraftRevision: null,
    revisionReason: null,
    reviewed: true,
    items: prepared.items.map(({ item }) => item),
  }), 409);

  await pool.query(
    "update event_days set customer_venue_instructions='Use rear door' where id=$1",
    [friday],
  );
  const changed = (await dailyBasis(db, bookingId, friday))!;
  assert.notEqual(changed.scopeRevision, hotel.scopeRevision);
  assert.equal(changed.pricingRevision, hotel.pricingRevision);
  assert.equal((await dailyBasis(db, bookingId, friday))!.scopeRevision, changed.scopeRevision);
});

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
  setTestConfig({ WEB_ORIGIN: "https://app.example.test" });
  const {
    rows: [readyNotice],
  } = await pool.query(
    `select n.*, o.name as organizer_name
      from notifications n join organizers o on o.id = n.organizer_id
      where n.type = 'quotation_sent' and n.payload->>'quotationId' = $1`,
    [sent.id],
  );
  // This email is only sent while the quotation is open, so read it before the answer.
  const quotationEmail = await buildNotificationEmail(db, readyNotice);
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

  const { rows: stored } = await pool.query(
    `select distinct on (n.source_event_id) n.*, o.name as organizer_name
      from notifications n join organizers o on o.id = n.organizer_id
      where n.type = 'quotation_responded' and n.payload->>'quotationId' = $1`,
    [sent.id],
  );

  assert.equal(await buildNotificationEmail(db, readyNotice), null);

  const emails = await Promise.all(
    stored.map((row) => buildNotificationEmail(db, row)),
  );

  // The response email asks to renew only while the organizer cannot manage.
  const responded = stored[0];

  const asksToRenew = async () =>
    (await buildNotificationEmail(db, responded))?.text.includes(
      "Renew to respond",
    );

  const setExpiry = (expiresAt: Date) =>
    pool.query(
      "update organizer_subscriptions set expires_at = $2 where organizer_id = $1",
      [responded.organizer_id, expiresAt],
    );

  const {
    rows: [subscription],
  } = await pool.query(
    "select expires_at from organizer_subscriptions where organizer_id = $1",
    [responded.organizer_id],
  );

  assert.equal(await asksToRenew(), false);
  await setExpiry(new Date(Date.now() - 30 * 86_400_000));
  assert.equal(await asksToRenew(), true);
  await setExpiry(subscription.expires_at);

  assert.equal(emails.length, 2);

  for (const email of [quotationEmail, ...emails])
    assert.match(email!.text, /₱11,000\.00/);

  assert.match(quotationEmail!.subject, /quotation is ready/);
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

test("included service drafts and day edits use the complete package-pinned service version", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
  const service = await insertServiceFixture(db, {
    slug: `included-sound-${randomUUID()}`,
    name: "Hourly sound",
    description: "Sound for the booked event",
    pricing_mode: "rate",
    rate_unit: "hour",
    base_price_minor: 14000,
  });
  const pkg = await insertPackageFixture(db, {
    slug: `included-sound-package-${randomUUID()}`,
    name: "Sound package",
    price: 1000,
    max_guests: 100,
  });

  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    service_id: service.id,
    included_minutes: 120,
    allow_extra_hours: true,
  });
  const newerVersionId = await reviseServiceFixture(db, service.id, {
    name: "Fixed base sound",
    pricing_mode: "base_excess",
    rate_unit: null,
    base_price_minor: 90000,
    included_minutes: 60,
    extra_hour_rate_minor: 33000,
  });

  await db
    .deleteFrom("event_days_services")
    .where("event_day_id", "=", friday)
    .execute();
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: pkg.id,
    added_by: "customer",
  });
  await insertDayServiceFixture(db, {
    event_day_id: friday,
    service_id: service.id,
    added_by: "customer",
    requested_hours: 3,
  });

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday)!;

  assert.equal(day.services[0]?.serviceVersionId, newerVersionId);
  assert.equal(day.services[0]?.includedMinutes, 120);
  const basis = await preparation(bookingId, friday);

  const items = basis.items.map(({ item }) => item);

  const extra = items.find((item) => item.serviceId === service.id);

  assert.ok(extra);
  assert.equal(extra.part, "hours");
  assert.equal(extra.fixedPriceMinor, 14000);

  await read(
    await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
      eventDayId: friday,
      expectedScopeRevision: basis.expectedScopeRevision,
      expectedPricingRevision: basis.expectedPricingRevision,
      expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
      expectedDraftRevision: null,
      currentOffer: basis.currentOffer,
      items,
      revisionReason: null,
      reviewed: false,
    }),
    200,
  );
  const { rows } = await pool.query(
    `select i.service_version_id, q.day_snapshot->'servicePricing'->$3 as breakdown
       from event_days_quotations q join event_days_quotations_items i on i.quotation_id=q.id
       where q.event_day_id=$1 and i.service_id=$2`,
    [friday, service.id, `service:${service.id}`],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].service_version_id, service.version_id);
  assert.equal(rows[0].breakdown.pricingMode, "base_excess");
  assert.equal(rows[0].breakdown.rateUnit, undefined);
  assert.equal(rows[0].breakdown.basePriceMinor, 0);
  assert.equal(rows[0].breakdown.extraHourRateMinor, 14000);

  const plan = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: "Use the package's sound service hours",
    packageId: day.packageId,
    venueId: day.venueId,
    services: [{ serviceId: service.id, requestedHours: 3 }],
  };
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: plan,
  });
  // Longer requests are accepted; the service sets no maximum.
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: { ...plan, services: [{ serviceId: service.id, requestedHours: 5 }] },
  });
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: plan,
  });

  const sent = await deliver(bookingId);
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: {
      ...plan,
      packageId: null,
      services: [{ serviceId: service.id, requestedHours: 2 }],
    },
  });
  const review = await db
    .selectFrom("event_days_quotation_reviews as r")
    .innerJoin("event_days_quotations as q", "q.id", "r.quotation_id")
    .select(["r.previous_snapshot", "r.current_snapshot"])
    .where("q.booking_quotation_id", "=", sent.id)
    .where("q.event_day_id", "=", friday)
    .where("r.change_type", "=", "service")
    .executeTakeFirstOrThrow();
  const { previous_snapshot: before, current_snapshot: after } = review;

  assert.ok(before && typeof before === "object" && !Array.isArray(before));
  assert.ok(after && typeof after === "object" && !Array.isArray(after));
  assert.deepEqual(
    [before.name, before.pricingMode, before.basePriceMinor],
    ["Hourly sound", "base_excess", 0],
  );
  assert.deepEqual(
    [after.name, after.pricingMode, after.basePriceMinor],
    ["Fixed base sound", "base_excess", 90000],
  );
});

test("direct and included venues follow published directions without repricing a booking", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const venue = await insertVenueFixture(db, {
    slug: `directions-${randomUUID()}`,
    name: "Old hall",
    fixed_price_pesos: 500,
    location: "Original street",
    published_at: new Date(),
  });
  const pkg = await insertPackageFixture(db, {
    slug: `directions-package-${randomUUID()}`,
    name: "Garden package",
    price: 1200,
    max_guests: 50,
    venue_id: venue.id,
    published_at: new Date(),
  });
  await insertDayVenueFixture(db, {
    event_day_id: friday,
    venue_id: venue.id,
    added_by: "customer",
  });
  await insertDayPackageFixture(db, {
    event_day_id: saturday,
    package_id: pkg.id,
    added_by: "customer",
  });

  await insertDayVenueFixture(db, {
    event_day_id: saturday,
    venue_id: venue.id,
    added_by: "customer",
  });
  await db
    .updateTable("event_days")
    .set({ venue_kind: "included" })
    .where("id", "=", saturday)
    .execute();

  const customerDays = async () => {
    const { bookingRequest } = await read(
      await call(
        `/booking-requests/${bookingId}`,
        "GET",
        undefined,
        customerCookie,
      ),
      200,
    );

    return bookingRequest.eventDays;
  };

  const original = await customerDays();
  assert.deepEqual(original[0].venueLocation, {
    address: "Original street",
    pin: null,
  });
  assert.deepEqual(original[1].venueLocation, original[0].venueLocation);
  await assert.rejects(
    reviseVenueFixture(db, venue.id, {
      location_point: "SRID=4326;POINT EMPTY",
    }),
    { code: "23514" },
  );
  await assert.rejects(
    reviseVenueFixture(db, venue.id, {
      location_point: "SRID=4326;POINT(121 14)",
      location: "  ",
    }),
    { code: "23514" },
  );
  const pin = { latitude: 14.117, longitude: 120.97 };
  await reviseVenueFixture(db, venue.id, {
    location_point: "SRID=4326;POINT(120.97 14.117)",
    location: "New entrance",
    fixed_price_pesos: 900,
  });

  const checkDirections = async () => {
    const [direct, included] = await customerDays();
    assert.equal(direct.venueVersionId, venue.version_id);
    assert.equal(included.packageVersionId, pkg.version_id);
    assert.deepEqual(direct.venueLocation, { address: "New entrance", pin });
    assert.deepEqual(included.venueLocation, direct.venueLocation);
    const details = await resolvePackageDetails(db, pkg);
    assert.equal(details.venue?.fixedPricePesos, 500);
    assert.equal(details.venue?.location, "New entrance");
    assert.deepEqual(details.venue?.locationPin, pin);
  };

  await checkDirections();
  await reviseVenueFixture(db, venue.id, {
    location: "Private draft",
    location_point: "SRID=4326;POINT(0 0)",
    published_at: null,
  });
  await checkDirections();
  await db
    .updateTable("venues")
    .set({ archived_at: new Date() })
    .where("id", "=", venue.id)
    .execute();
  const archivedDays = await customerDays();

  for (const day of archivedDays)
    assert.deepEqual(day.venueLocation, { address: "New entrance", pin });
});

test("catalog edits leave quote prices pinned until an organizer updates one selection", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const addonId = randomUUID();
  const suffix = randomUUID();
  const service = await insertServiceFixture(db, {
    slug: `pinned-service-${suffix}`,
    name: "Pinned sound",
    description: "Sound",
    pricing_mode: "base_excess",
    base_price_minor: 30000,
    included_minutes: 120,
    extra_hour_rate_minor: 14000,
  });
  const pkg = await insertPackageFixture(db, {
    slug: `pinned-package-${suffix}`,
    name: "Pinned package",
    price: 1000,
    max_guests: 50,
    addons: JSON.stringify([
      { id: addonId, label: "Album", unit: "item", priceMinor: 8000 },
    ]),
  });
  const venue = await insertVenueFixture(db, {
    slug: `pinned-venue-${suffix}`,
    name: "Pinned venue",
    location: "Original entrance",
    location_point: "SRID=4326;POINT(121 14)",
    published_at: new Date(),
    fixed_price_pesos: 500,
    included_minutes: 120,
    overtime_rate_minor: 9000,
  });
  await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
  await db
    .deleteFrom("event_days_services")
    .where("event_day_id", "=", friday)
    .execute();
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    // Follows the service, so a repin moves to the newer extra rate.
    service_id: service.id,
  });
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: pkg.id,
    added_by: "customer",
    addon_quantities: JSON.stringify([{ addonId, quantity: 1 }]),
  });
  await insertDayVenueFixture(db, {
    event_day_id: friday,
    venue_id: venue.id,
    added_by: "customer",
    excess_minutes: 60,
  });
  await insertDayServiceFixture(db, {
    event_day_id: friday,
    service_id: service.id,
    added_by: "customer",
    requested_hours: 3,
  });

  const lineAmount = async (type: string, part: string) =>
    (await preparation(bookingId, friday)).items.find(
      ({ item }) => item.type === type && item.part === part,
    )?.item.fixedPriceMinor;

  assert.equal(await lineAmount("package", "base"), 100000);
  assert.equal(await lineAmount("package", "item"), 8000);
  assert.equal(await lineAmount("service", "hours"), 14000);
  assert.equal(await lineAmount("venue", "overtime"), 9000);

  const sent = await deliver(bookingId);
  const before = await pool.query(
    "select i.* from event_days_quotations_items i join event_days_quotations q on q.id=i.quotation_id where q.booking_quotation_id=$1 order by i.id",
    [sent.id],
  );
  const savedBasis = await preparation(bookingId, friday);

  const { draft } = await read(
    await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
      eventDayId: friday,
      expectedScopeRevision: savedBasis.expectedScopeRevision,
      expectedPricingRevision: savedBasis.expectedPricingRevision,
      expectedDayUpdatedAt: savedBasis.expectedDayUpdatedAt,
      currentOffer: savedBasis.currentOffer,
      expectedDraftRevision: null,
      items: savedBasis.items.map(({ item }) => item),
      revisionReason: "Prepare a replacement quotation",
      reviewed: false,
    }),
    200,
  );

  const original = await preparation(bookingId, friday);
  const nextService = await reviseServiceFixture(db, service.id, {
    extra_hour_rate_minor: 21000,
  });
  const nextPackage = await revisePackageFixture(db, pkg.id, {
    price: 1500,
    addons: "[]",
  });
  const nextVenue = await reviseVenueFixture(db, venue.id, {
    name: "Updated venue",
    location: "New entrance",
    location_point: "SRID=4326;POINT(120.96 14.21)",
    overtime_rate_minor: 17000,
  });
  assert.notEqual(nextService, service.version_id);

  const unchanged = await preparation(bookingId, friday);
  assert.equal(unchanged.draft?.revision, draft.revision);
  assert.equal(
    unchanged.expectedPricingRevision,
    original.expectedPricingRevision,
  );
  assert.equal(await lineAmount("package", "item"), 8000);
  assert.equal(await lineAmount("service", "hours"), 14000);
  assert.equal(await lineAmount("venue", "overtime"), 9000);

  const state = await workflow(bookingId);

  const day = state.days.find(({ id }) => id === friday)!;

  assert.equal(day.packageVersionId, pkg.version_id);
  assert.equal(day.latestPackageVersionId, nextPackage);
  assert.equal(day.venueVersionId, venue.version_id);
  assert.equal(day.latestVenueVersionId, nextVenue);
  assert.deepEqual(day.venueLocation, {
    address: "New entrance",
    pin: { latitude: 14.21, longitude: 120.96 },
  });
  await assert.rejects(
    db
      .updateTable("event_days_package")
      .set({ package_version_id: nextVenue })
      .where("event_day_id", "=", friday)
      .execute(),
    { code: "23503" },
  );
  await assert.rejects(
    db
      .updateTable("service_versions")
      .set({ name: "Modified version" })
      .where("id", "=", service.version_id)
      .execute(),
    { code: "23514" },
  );
  const path = `${inquiryPath(bookingId)}/use-latest-version`;
  const payload = {
    kind: "package",
    itemId: pkg.id,
    eventDayId: friday,
    expectedDayUpdatedAt: day.updatedAt,
  };
  await read(await call(path, "POST", payload, foreignAdminCookie), 404);
  await read(
    await call(path, "POST", {
      ...payload,
      expectedDayUpdatedAt: "2000-01-01T00:00:00Z",
    }),
    409,
  );
  const revised = inquiryWorkflowSchema.parse(
    await read(await call(path, "POST", payload), 200),
  );

  const revisedDay = revised.days.find(({ id }) => id === friday)!;

  assert.equal(revisedDay.packageVersionId, nextPackage);
  assert.equal(revisedDay.venueVersionId, venue.version_id);
  assert.equal(revisedDay.services[0].serviceVersionId, service.version_id);
  assert.equal((await preparation(bookingId, friday)).draft, null);
  assert.equal(await lineAmount("package", "base"), 150000);
  assert.equal(await lineAmount("package", "item"), undefined);
  assert.equal(await lineAmount("service", "hours"), 21000);
  assert.equal(await lineAmount("venue", "overtime"), 9000);
  assert.deepEqual(
    (
      await pool.query(
        "select i.* from event_days_quotations_items i join event_days_quotations q on q.id=i.quotation_id where q.booking_quotation_id=$1 order by i.id",
        [sent.id],
      )
    ).rows,
    before.rows,
  );

  await revisePackageFixture(db, pkg.id, { venue_id: venue.id });

  const withVenue = inquiryWorkflowSchema
    .parse(
      await read(
        await call(path, "POST", {
          ...payload,
          expectedDayUpdatedAt: revisedDay.updatedAt,
        }),
        200,
      ),
    )
    .days.find(({ id }) => id === friday)!;

  assert.equal(withVenue.packageVenueName, "Pinned venue");
  assert.equal(withVenue.venueKind, "included");
  assert.equal(withVenue.venueName, "Pinned venue");
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: {
      date: withVenue.date,
      startsAt: withVenue.startsAt,
      endsAt: withVenue.endsAt,
      guestCount: withVenue.guestCount,
      setup: withVenue.setup,
      notes: "Update the day without changing its venue",
      packageId: pkg.id,
      venueId: venue.id,
    },
  });

  const savedDay = (await workflow(bookingId)).days.find(
    ({ id }) => id === friday,
  )!;

  assert.equal(savedDay.venueVersionId, venue.version_id);
  assert.equal(savedDay.venueName, "Pinned venue");
});

async function deliver(
  bookingId: string,
  repricedDay?: string,
  adjustments: number[] = [],
  editItems: (
    items: QuotationItemInput[],
    dayId: string,
  ) => QuotationItemInput[] = (items) => items,
  payment: Pick<
    SendQuotationInput,
    "downPayment" | "expiryDays" | "autoConfirm" | "previousPaymentMinor"
  > = { downPayment: null, expiryDays: null },
  includePendingReviews = false,
  omitMaterialScope = false,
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
        revisionReason: day.id === repricedDay ? "Updated booking terms" : null,
        reviewed: true,
        items,
      }),
      200,
    );

    const comparison = includePendingReviews
      ? await read(await call(`${inquiryPath(bookingId)}/quotations/comparison?eventDayId=${day.id}`), 200)
      : null;

    days.push({
      eventDayId: day.id,
      expectedDraftRevision: draft.revision,
      expectedPendingReviewIds: comparison?.reviews
        .filter((review: { status: string }) => review.status === "pending")
        .map((review: { id: string }) => review.id) ?? [],
    });
  }

  if (omitMaterialScope)
    await pool.query(
      `update event_days_quotations s
       set day_snapshot = s.day_snapshot - 'materialScopeRevision'
       from booking_quotations q
       where q.id = s.booking_quotation_id and q.booking_request_id = $1 and q.status = 'draft'`,
      [bookingId],
    );

  return bookingQuotationSchema.parse(
    (
      await read(
        await call(`${inquiryPath(bookingId)}/quotations/send`, "POST", {
          requestId: randomUUID(),
          days,
          ...payment,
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

for (const destination of ["separate", "included", "customer_provided"] as const) {
  test(`submitted venue journey resolves help as ${destination} and preserves quote history`, async (t) => {
    const pkg = await insertPackageFixture(db, {
      name: "Venue journey package",
      slug: `venue-journey-${randomUUID()}`,
      duration_minutes: 120,
      price: 2000,
      max_guests: 60,
      venue_id: destination === "included" ? venueId : null,
      published_at: new Date(),
    });

    const day = (date: string) => ({
      date,
      guestCount: 20,
      packageId: pkg.id,
      startsAt: `${date}T08:00:00Z`,
      endsAt: `${date}T10:00:00Z`,
    });

    const created = (await read(await call("/booking-requests", "POST", {
      submissionKey: randomUUID(),
      eventType: "Meeting",
      timeZone: "Asia/Manila",
      contactName: "Customer",
      phoneNumber: "09123456789",
      requestedDays: [
        { ...day("2098-05-01"), venueKind: "help_requested", venueId: null },
        {
          ...day("2098-05-02"),
          venueKind: "customer_provided",
          venueId: null,
          customerVenue: { name: " Hotel ", address: " Main Street ", instructions: " Private entry " },
        },
      ],
    }, customerCookie), 201)).bookingRequest;
    const [help, hotel] = created.eventDays;
    assert.equal(help.venueKind, "help_requested");
    assert.deepEqual(hotel.customerVenue, {
      name: "Hotel", address: "Main Street", instructions: "Private entry",
    });

    const state = await workflow(created.id);

    const helpDay = state.days.find(({ id }) => id === help.id)!;

    const choice = destination === "customer_provided"
      ? { venueKind: destination, venueId: null, customerVenue: { name: "Hall B", address: "Other Street", instructions: null } }
      : { venueKind: destination, venueId };

    const plan = {
      date: helpDay.date,
      startsAt: helpDay.startsAt,
      endsAt: helpDay.endsAt,
      guestCount: helpDay.guestCount,
      packageId: helpDay.packageId,
      setup: helpDay.setup,
      notes: helpDay.notes,
      services: helpDay.services.map(({ serviceId, requestedHours, notes }) => ({
        serviceId,
        ...(requestedHours !== null && { requestedHours }),
        ...(notes !== null && { notes }),
      })),
      ...choice,
    };

    const resolved = inquiryWorkflowSchema.parse(await changeDay(created.id, {
      kind: "save_day", eventDayId: help.id, day: plan,
    }));
    assert.equal(resolved.days.find(({ id }) => id === help.id)?.venueKind, destination);
    const quote = await deliver(created.id, undefined, [], undefined, {
      expiryDays: 7, downPayment: { type: "fixed", value: 100 },
    });
    await answer(quote.id, "accepted");
    const approved = await workflow(created.id);

    const hotelPlan = approved.days.find(({ id }) => id === hotel.id)!;

    const decision = approved.dayDecisions.find(({ eventDayId }) => eventDayId === hotel.id)!;

    assert.ok(decision.confirmedAt);
    const customerPath = `/booking-requests/${created.id}`;
    const booking = (await read(await call(customerPath, "GET", undefined, customerCookie), 200)).bookingRequest;
    const editPath = `${customerPath}/days/${hotel.id}/requested-change`;

    const edit = (address: string, expectedUpdatedAt: string) => ({
      kind: "venue_change",
      expectedUpdatedAt,
      payload: { venueKind: "customer_provided", customerVenue: { name: " Hotel ", address, instructions: " Private entry " } },
    });

    const unchanged = (await read(await call(editPath, "POST", edit(" Main Street ", booking.updatedAt), customerCookie), 200)).bookingRequest;
    assert.equal(unchanged.updatedAt, booking.updatedAt);
    assert.equal(unchanged.eventDays.find((item: { id: string }) => item.id === hotel.id).updatedAt, hotelPlan.updatedAt);
    assert.equal((await workflow(created.id)).dayDecisions.find(({ eventDayId }) => eventDayId === hotel.id)?.confirmedAt, decision.confirmedAt);
    assert.equal(await storedQuotationStatus(quote.id), "sent");
    const { dailyBasis } = await import("../src/services/quotations/daily-quotation.js");
    const before = (await dailyBasis(db, created.id, hotel.id))!;
    const staleDays = [];

    for (const eventDayId of [help.id, hotel.id]) {
      const basis = await preparation(created.id, eventDayId);

      const { draft } = await read(await call(`${inquiryPath(created.id)}/quotations/draft`, "POST", {
        eventDayId,
        expectedScopeRevision: basis.expectedScopeRevision,
        expectedPricingRevision: basis.expectedPricingRevision,
        expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
        currentOffer: basis.currentOffer,
        expectedDraftRevision: basis.draft?.revision ?? null,
        revisionReason: null,
        reviewed: true,
        items: basis.items.map(({ item }) => item),
      }), 200);

      staleDays.push({ eventDayId, expectedDraftRevision: draft.revision, expectedPendingReviewIds: [] });
    }

    const changed = (await read(await call(editPath, "POST", edit("New Street", unchanged.updatedAt), customerCookie), 200)).bookingRequest;
    assert.notEqual(changed.updatedAt, unchanged.updatedAt);
    const after = (await dailyBasis(db, created.id, hotel.id))!;
    assert.notEqual(after.scopeRevision, before.scopeRevision);
    assert.equal(after.pricingRevision, before.pricingRevision);
    assert.equal(await storedQuotationStatus(quote.id), "outdated");
    assert.equal((await workflow(created.id)).dayDecisions.find(({ eventDayId }) => eventDayId === hotel.id)?.confirmedAt, null);
    await changeDay(created.id, { kind: "confirm_day", eventDayId: hotel.id });
    await read(await call(`${inquiryPath(created.id)}/quotations/send`, "POST", {
      requestId: randomUUID(), days: staleDays, expiryDays: 7, downPayment: null,
    }), 409);
    const { config } = await import("../src/env.js");
    const oldSecret = config.XENDIT_SECRET_KEY;
    const oldWebhook = config.XENDIT_WEBHOOK_SECRET;
    const originalFetch = globalThis.fetch;
    let providerCalled = false;

    config.XENDIT_SECRET_KEY = "test-secret";
    config.XENDIT_WEBHOOK_SECRET = "test-webhook";
    globalThis.fetch = async () => {
      providerCalled = true;
      throw new Error("Provider calls are forbidden in this test");
    };

    try {
      await read(await call(`/quotations/${quote.id}/payment`, "POST", {}, customerCookie), 409);
      assert.equal(providerCalled, false);
    } finally {
      config.XENDIT_SECRET_KEY = oldSecret;
      config.XENDIT_WEBHOOK_SECRET = oldWebhook;
      globalThis.fetch = originalFetch;
    }

    const reopened = bookingQuotationSchema.parse((await read(await call(`/quotations/${quote.id}`, "GET", undefined, customerCookie), 200)).quotation);
    assert.deepEqual(reopened.days.find(({ eventDayId }) => eventDayId === hotel.id)?.venue, {
      venueKind: "customer_provided", venueName: "Hotel", address: "Main Street",
    });
    assert.equal(reopened.customerResponse, "accepted");
    assert.equal(JSON.stringify(reopened).includes("Private entry"), false);

    const automatic = destination !== "separate";
    const replacement = await deliver(created.id, undefined, [], undefined, automatic
      ? { expiryDays: 7, downPayment: { type: "fixed", value: 100 }, autoConfirm: true }
      : { expiryDays: 7, downPayment: null }, true);
    assert.deepEqual(replacement.days.find(({ eventDayId }) => eventDayId === hotel.id)?.venue, {
      venueKind: "customer_provided", venueName: "Hotel", address: "New Street",
    });
    assert.notEqual(replacement.customerResponse, "accepted");
    await confirm(created.id, replacement.id, 409);
    await answer(replacement.id, "accepted");

    if (automatic) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO booking_payments (organizer_id, booking_request_id, booking_quotation_id,
           amount_minor, currency, checkout_expires_at, xendit_business_id)
         SELECT organizer_id, id, $2, 10000, 'PHP', clock_timestamp() + interval '15 minutes',
           'booking-payments-test' FROM booking_requests WHERE id=$1 RETURNING id`,
        [created.id, replacement.id],
      );
      const reference = rows[0]!.id;
      const payment = {
        reference_id: reference, payment_id: randomUUID(), business_id: "booking-payments-test",
        currency: "PHP", type: "PAY", status: "SUCCEEDED", capture_method: "AUTOMATIC",
        request_amount: 100,
        captures: [{ capture_id: randomUUID(), capture_amount: 100, capture_timestamp: new Date().toISOString() }],
      };
      await mockBookingCapture(t, payment);

      for (let attempt = 0; attempt < 2; attempt++)
        await read(await bookingWebhook("payment.capture", payment), 200);

      const paid = await pool.query("SELECT status, review_reason FROM booking_payments WHERE id=$1", [reference]);
      assert.deepEqual(paid.rows, [{ status: "paid", review_reason: null }]);
      const notices = await pool.query("SELECT type FROM notifications WHERE source_event_id=$1 ORDER BY type", [reference]);
      assert.deepEqual(notices.rows.map(({ type }) => type), ["payment_received", "payment_sent"]);
    } else {
      await confirm(created.id, replacement.id);
    }

    const confirmed = await workflow(created.id);
    assert.equal(confirmed.days.length, 2);
    assert.ok(confirmed.days.every(({ status }) => status === "scheduled"));
  });
}

test("quotation snapshots expose the venue but not private instructions", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await pool.query(
    `update event_days set venue_kind='customer_provided', customer_venue_name='Hotel',
       customer_venue_address='Main Street', customer_venue_instructions='Private entry'
     where id=$1`,
    [friday],
  );
  await pool.query("update event_days set venue_kind='help_requested' where id=$1", [saturday]);
  const quote = await deliver(bookingId);
  assert.deepEqual(quote.days.find((day) => day.eventDayId === friday)?.venue, {
    venueKind: "customer_provided", venueName: "Hotel", address: "Main Street",
  });
  assert.deepEqual(quote.days.find((day) => day.eventDayId === saturday)?.venue, {
    venueKind: "help_requested",
  });
  assert.equal(JSON.stringify(quote).includes("Private entry"), false);
});

test("manual and covered automatic confirmation stop on a live help request", async () => {
  const { bookingId, saturday } = await fixture();
  await pool.query("update event_days set venue_kind='help_requested' where id=$1", [saturday]);
  const first = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7, downPayment: { type: "fixed", value: 2_000 },
  });
  await answer(first.id, "accepted");
  await recordPaidDownPayment(bookingId, first.id, 200_000);
  const quote = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7, downPayment: { type: "fixed", value: 1_500 },
    autoConfirm: true, previousPaymentMinor: 200_000,
  });
  assert.equal(quote.payment.dueMinor, 0);
  await answer(quote.id, "accepted");
  const state = confirmationStateSchema.parse(
    await read(await call(`${inquiryPath(bookingId)}/confirmation`), 200),
  );
  assert.equal(state.canConfirm, false);
  assert.ok(state.blockers.some((blocker) => blocker.eventDayId === saturday && /venue help/i.test(blocker.message)));
  await confirm(bookingId, quote.id, 409);
  const result = await pool.query("select status from event_days where id=$1", [saturday]);
  assert.equal(result.rows[0].status, "requested");
});

test("a repeated verified payment cannot bypass a live venue help request", async (t) => {
  const { bookingId, saturday } = await fixture();
  await pool.query("update event_days set venue_kind='help_requested' where id=$1", [saturday]);
  const quote = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7, downPayment: { type: "fixed", value: 2_000 }, autoConfirm: true,
  });
  await answer(quote.id, "accepted");
  const { rows } = await pool.query<{ id: string }>(
    `insert into booking_payments (organizer_id, booking_request_id, booking_quotation_id,
       amount_minor, currency, checkout_expires_at, xendit_business_id)
     select organizer_id, id, $2, 200000, 'PHP', clock_timestamp() + interval '15 minutes',
       'booking-payments-test' from booking_requests where id=$1 returning id`,
    [bookingId, quote.id],
  );
  const reference = rows[0]!.id;
  const payment = {
    reference_id: reference, payment_id: randomUUID(), business_id: "booking-payments-test",
    currency: "PHP", type: "PAY", status: "SUCCEEDED", capture_method: "AUTOMATIC",
    request_amount: 2_000,
    captures: [{ capture_id: randomUUID(), capture_amount: 2_000, capture_timestamp: new Date().toISOString() }],
  };
  await mockBookingCapture(t, payment);

  for (let attempt = 0; attempt < 2; attempt++)
    await read(await bookingWebhook("payment.capture", payment), 200);

  const saved = await pool.query("select status, review_reason from booking_payments where id=$1", [reference]);
  assert.deepEqual(saved.rows, [{ status: "paid", review_reason: null }]);
  const day = await pool.query("select status from event_days where id=$1", [saturday]);
  assert.equal(day.rows[0].status, "requested");
});

async function recordPaidDownPayment(
  bookingId: string,
  quotationId: string,
  amount: number,
) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO booking_payments (
       organizer_id, booking_request_id, booking_quotation_id, amount_minor,
       currency, status, checkout_expires_at, paid_at, xendit_payment_id
     )
     SELECT organizer_id, id, $2, $3, 'PHP', 'paid',
       clock_timestamp() + interval '15 minutes', clock_timestamp(), $4
     FROM booking_requests WHERE id = $1
     RETURNING id`,
    [bookingId, quotationId, amount, randomUUID()],
  );

  return rows[0]!.id;
}

test("verified captures are recorded once and a superseded checkout cannot confirm the booking", async (t) => {
  const { bookingId } = await fixture();
  const terms = {
    expiryDays: 7 as const,
    downPayment: { type: "fixed" as const, value: 2_000 },
    autoConfirm: true,
  };
  const original = await deliver(bookingId, undefined, [], undefined, terms);
  await answer(original.id, "accepted");
  await read(
    await call(`/quotations/${original.id}/payment`, "POST", {}, otherCookie),
    404,
  );
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO booking_payments (
       organizer_id, booking_request_id, booking_quotation_id, amount_minor,
       currency, checkout_expires_at, xendit_business_id
     )
     SELECT organizer_id, id, $2, 200000, 'PHP',
       clock_timestamp() + interval '15 minutes', 'booking-payments-test'
     FROM booking_requests WHERE id = $1
     RETURNING id`,
    [bookingId, original.id],
  );
  const reference = rows[0]!.id;
  const revised = await deliver(bookingId, undefined, [], undefined, terms);
  await answer(revised.id, "accepted");

  const providerPayment = {
    reference_id: reference,
    payment_id: randomUUID(),
    business_id: "booking-payments-test",
    currency: "PHP",
    type: "PAY",
    status: "SUCCEEDED",
    capture_method: "AUTOMATIC",
    request_amount: 2_000,
    captures: [
      {
        capture_id: randomUUID(),
        capture_amount: 2_000,
        capture_timestamp: new Date().toISOString(),
      },
    ],
  };

  const callback = (created: string) =>
    bookingWebhook("payment.capture", providerPayment, created);

  let verified = { ...providerPayment, request_amount: 2_001 };

  await mockBookingXendit(t, async (url) => {
    assert.equal(url, `https://api.xendit.co/v3/payments/${providerPayment.payment_id}`);

    return Response.json(verified);
  });

  await read(await callback("2026-12-01T00:00:00Z"), 200);

  const bookingPayment = async () =>
    (
      await pool.query(
        "SELECT status, review_reason FROM booking_payments WHERE id = $1",
        [reference],
      )
    ).rows[0];

  assert.deepEqual(await bookingPayment(), {
    status: "pending",
    review_reason: null,
  });

  const paymentNotices = async () =>
    (
      await pool.query(
        `SELECT n.type, n.recipient_user_id, n.payload, e.notification_id AS email
       FROM notifications n LEFT JOIN notification_emails e ON e.notification_id = n.id
      WHERE n.source_event_id = $1 ORDER BY n.type`,
        [reference],
      )
    ).rows;

  assert.deepEqual(await paymentNotices(), []);
  verified = providerPayment;
  await read(await callback("2026-12-01T00:00:01Z"), 200);
  await read(await callback("2026-12-01T00:00:02Z"), 200);
  assert.deepEqual(await paymentNotices(), [
    {
      type: "payment_received",
      recipient_user_id: adminId,
      payload: {
        bookingRequestId: bookingId,
        organizerId: testOrganizerId,
        amountMinor: 200000,
        currency: "PHP",
      },
      email: null,
    },
    {
      type: "payment_sent",
      recipient_user_id: customerId,
      payload: {
        bookingRequestId: bookingId,
        amountMinor: 200000,
        currency: "PHP",
      },
      email: null,
    },
  ]);
  assert.deepEqual(await bookingPayment(), {
    status: "paid",
    review_reason: "superseded",
  });
  const state = await workflow(bookingId);
  assert.ok(state.days.every(({ status }) => status === "requested"));
  await confirm(bookingId, revised.id, 409);
});

async function mockBookingXendit(
  t: TestContext,
  fetch: typeof globalThis.fetch,
) {
  const { config } = await import("../src/env.js");
  const settings = {
    XENDIT_SECRET_KEY: config.XENDIT_SECRET_KEY,
    XENDIT_WEBHOOK_SECRET: config.XENDIT_WEBHOOK_SECRET,
    WEB_ORIGIN: config.WEB_ORIGIN,
  };
  config.XENDIT_SECRET_KEY = "test-secret";
  config.XENDIT_WEBHOOK_SECRET = "test-booking-callback";
  config.WEB_ORIGIN = "https://salikha.example.test";
  t.after(() => {
    Object.assign(config, settings);
  });

  return t.mock.method(globalThis, "fetch", fetch);
}

async function mockBookingCapture<T extends { payment_id: string }>(
  t: TestContext,
  payment: T,
) {
  await mockBookingXendit(t, async (url) => {
    assert.equal(
      url,
      `https://api.xendit.co/v3/payments/${payment.payment_id}`,
    );

    return Response.json(payment);
  });
}

function bookingWebhook<T extends { business_id: string }>(
  event: string,
  data: T,
  created = new Date().toISOString(),
) {
  return app.request("/v1/webhooks/xendit", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-callback-token": "test-booking-callback",
    },
    body: JSON.stringify({
      event,
      business_id: data.business_id,
      data,
      created,
    }),
  });
}

async function settlementFixture(
  t: TestContext,
  prepare?: (bookingId: string) => Promise<void>,
) {
  const { bookingId } = await fixture();

  if (prepare) await prepare(bookingId);

  const quote = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 2_000 },
    autoConfirm: true,
  });
  await answer(quote.id, "accepted");
  const path = `/quotations/${quote.id}`;
  const capture = {
    capture_id: randomUUID(),
    capture_amount: 2_000,
    capture_timestamp: new Date(Date.now() - 60_000).toISOString(),
  };
  const session = {
    payment_session_id: randomUUID(),
    payment_id: randomUUID(),
    payment_request_id: randomUUID(),
    reference_id: "",
    business_id: "booking-payments-test",
    amount: 2_000,
    currency: "PHP",
    session_type: "PAY",
    mode: "PAYMENT_LINK",
    status: "COMPLETED",
    expires_at: "",
    payment_link_url: "https://checkout.example.test/booking",
  };
  const payment = {
    payment_id: session.payment_id,
    payment_request_id: session.payment_request_id,
    reference_id: randomUUID(),
    business_id: session.business_id,
    type: "PAY",
    status: "SUCCEEDED",
    capture_method: "AUTOMATIC",
    currency: session.currency,
    request_amount: session.amount,
    captures: [capture],
  };

  const provider = {
    lookupSession: () => Response.json(session),
    lookupPayment: async (_signal?: AbortSignal | null) =>
      Response.json(payment),
    beforeSavingSession: async () => {},
  };

  const fetch = await mockBookingXendit(t, async (url, init) => {
    if (url === "https://api.xendit.co/sessions" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.amount, session.amount);
      assert.equal(body.currency, session.currency);
      session.reference_id = body.reference_id;
      session.expires_at = body.expires_at;
      await provider.beforeSavingSession();

      return Response.json({ ...session, status: "ACTIVE", payment_id: null });
    }

    if (url === `https://api.xendit.co/sessions/${session.payment_session_id}`)
      return provider.lookupSession();

    if (
      typeof url === "string" &&
      url.startsWith("https://api.xendit.co/v3/payments/")
    )
      return provider.lookupPayment(init?.signal);

    throw new Error(`Unexpected provider request: ${String(url)}`);
  });

  const paymentRow = async () =>
    (
      await pool.query(
        `SELECT status, paid_at, review_reason, xendit_session_id, xendit_payment_id
       FROM booking_payments WHERE id=$1`,
        [session.reference_id],
      )
    ).rows[0];

  const confirmationCount = async () =>
    (
      await pool.query(
        `SELECT count(*)::int AS count FROM messages m
       JOIN conversations c ON c.id=m.conversation_id
       WHERE c.booking_request_id=$1 AND m.inquiry_milestone='booking_confirmed'`,
        [bookingId],
      )
    ).rows[0].count;

  async function assertSettlement(
    reviewReason: string | null,
    confirmations: number,
  ) {
    assert.deepEqual(await paymentRow(), {
      status: "paid",
      paid_at: new Date(capture.capture_timestamp),
      review_reason: reviewReason,
      xendit_session_id: session.payment_session_id,
      xendit_payment_id: session.payment_id,
    });
    const receipts = await pool.query(
      "SELECT id FROM booking_payments WHERE booking_request_id=$1 AND status='paid'",
      [bookingId],
    );
    assert.deepEqual(receipts.rows, [{ id: session.reference_id }]);
    const notices = await pool.query(
      "SELECT type, recipient_user_id FROM notifications WHERE source_event_id=$1 ORDER BY type",
      [session.reference_id],
    );
    assert.deepEqual(notices.rows, [
      { type: "payment_received", recipient_user_id: adminId },
      { type: "payment_sent", recipient_user_id: customerId },
    ]);
    assert.equal(await confirmationCount(), confirmations);
  }

  return {
    bookingId,
    session,
    capture,
    provider,
    fetch,
    paymentRow,
    confirmationCount,
    assertSettlement,
    start: async (status = 200) =>
      read(await call(`${path}/payment`, "POST", {}, customerCookie), status),
    quote: async (cookie = customerCookie, status = 200) =>
      read(await call(path, "GET", undefined, cookie), status),
    completed: async (status = 200, created?: string, overrides = {}) =>
      read(
        await bookingWebhook(
          "payment_session.completed",
          { ...session, ...overrides },
          created,
        ),
        status,
      ),
  };
}

test("venue holds cover each day and checkout retries reuse them", async (t) => {
  const { config } = await import("../src/env.js");
  const previous = config.VENUE_SLOT_RULES_ENABLED;
  config.VENUE_SLOT_RULES_ENABLED = "true";
  t.after(() => {
    config.VENUE_SLOT_RULES_ENABLED = previous;
  });

  const venue = randomUUID();
  await insertVenueFixture(db, {
    id: venue,
    organizer_id: testOrganizerId,
    slug: `hold-${venue}`,
    name: "Checkout hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  });
  await pool.query("UPDATE venues SET max_simultaneous_events=1 WHERE id=$1", [
    venue,
  ]);

  const flow = await settlementFixture(t, async (bookingId) => {
    const days = await pool.query(
      "SELECT id FROM event_days WHERE booking_request_id=$1 ORDER BY event_date",
      [bookingId],
    );

    for (const day of days.rows) {
      await pool.query(
        "UPDATE event_days SET venue_kind='separate' WHERE id=$1",
        [day.id],
      );
      await insertDayVenueFixture(db, {
        event_day_id: day.id,
        venue_id: venue,
        added_by: "customer",
      });
    }
  });

  flow.provider.lookupSession = () =>
    Response.json({ ...flow.session, status: "ACTIVE", payment_id: null });
  const first = await flow.start();
  const second = await flow.start();
  assert.deepEqual(second, first);
  const rows = await pool.query(
    "SELECT state, booking_payment_id, hold_deadline FROM venue_reservations WHERE booking_request_id=$1 ORDER BY event_day_id",
    [flow.bookingId],
  );
  assert.equal(rows.rowCount, 2);
  assert.ok(
    rows.rows.every(
      (row) =>
        row.state === "held" &&
        row.booking_payment_id === flow.session.reference_id &&
        row.hold_deadline.toISOString() === first.expiresAt,
    ),
  );
  assert.equal(
    flow.fetch.mock.calls.filter((call) => call.arguments[1]?.method === "POST")
      .length,
    1,
  );
  flow.provider.lookupSession = () => Response.json(flow.session);
  await flow.completed();
  assert.deepEqual(
    (
      await pool.query(
        "SELECT DISTINCT state FROM venue_reservations WHERE booking_request_id=$1",
        [flow.bookingId],
      )
    ).rows,
    [{ state: "secured" }],
  );
  assert.equal((await flow.paymentRow()).status, "paid");
});

test("no-deposit confirmation reserves the venue and reports a full interval to organizers", async (t) => {
  const { config } = await import("../src/env.js");
  const previous = config.VENUE_SLOT_RULES_ENABLED;
  config.VENUE_SLOT_RULES_ENABLED = "true";
  t.after(() => {
    config.VENUE_SLOT_RULES_ENABLED = previous;
  });
  const venue = randomUUID();
  await insertVenueFixture(db, {
    id: venue,
    organizer_id: testOrganizerId,
    slug: `confirm-${venue}`,
    name: "Confirm hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  });
  await pool.query("UPDATE venues SET max_simultaneous_events=1 WHERE id=$1", [
    venue,
  ]);

  const setup = async () => {
    const booking = await fixture();
    await pool.query(
      "UPDATE event_days SET venue_kind='separate' WHERE id=$1",
      [booking.friday],
    );
    await insertDayVenueFixture(db, {
      event_day_id: booking.friday,
      venue_id: venue,
      added_by: "customer",
    });

    return booking;
  };

  const first = await setup();
  const firstQuote = await deliver(first.bookingId);
  await answer(firstQuote.id, "accepted");
  await confirm(first.bookingId, firstQuote.id);
  const second = await setup();
  const secondQuote = await deliver(second.bookingId);
  await answer(secondQuote.id, "accepted");
  const result = await confirm(second.bookingId, secondQuote.id, 409);
  assert.deepEqual(result.venueConflict, {
    venueId: venue,
    eventDayId: second.friday,
    startsAt: "2099-01-01T08:00:00.000Z",
    endsAt: "2099-01-01T10:00:00.000Z",
    taken: 1,
    requested: 1,
    limit: 1,
  });
  assert.deepEqual(
    (
      await pool.query(
        "SELECT state FROM venue_reservations WHERE booking_request_id=$1",
        [first.bookingId],
      )
    ).rows,
    [{ state: "secured" }],
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM venue_reservations WHERE booking_request_id=$1",
        [second.bookingId],
      )
    ).rows[0].n,
    0,
  );
});

test("a full venue blocks checkout without exposing its count", async (t) => {
  const { config } = await import("../src/env.js");
  const previous = config.VENUE_SLOT_RULES_ENABLED;
  config.VENUE_SLOT_RULES_ENABLED = "true";
  t.after(() => {
    config.VENUE_SLOT_RULES_ENABLED = previous;
  });
  const venue = randomUUID();
  const version = await insertVenueFixture(db, {
    id: venue,
    organizer_id: testOrganizerId,
    slug: `full-${venue}`,
    name: "Full hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  });
  await pool.query("UPDATE venues SET max_simultaneous_events=1 WHERE id=$1", [
    venue,
  ]);
  const other = await fixture(false);
  await pool.query(
    `INSERT INTO venue_reservations (organizer_id,booking_request_id,event_day_id,venue_id,venue_version_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes,state)
     VALUES ($1,$2,$3,$4,$5,'2099-01-01 08:00Z','2099-01-01 10:00Z',0,0,'secured')`,
    [testOrganizerId, other.bookingId, other.friday, venue, version.version_id],
  );

  const flow = await settlementFixture(t, async (bookingId) => {
    const day = (
      await pool.query(
        "SELECT id FROM event_days WHERE booking_request_id=$1 ORDER BY event_date LIMIT 1",
        [bookingId],
      )
    ).rows[0].id;
    await pool.query(
      "UPDATE event_days SET venue_kind='separate' WHERE id=$1",
      [day],
    );
    await insertDayVenueFixture(db, {
      event_day_id: day,
      venue_id: venue,
      added_by: "customer",
    });
  });

  const result = await flow.start(409);
  assert.match(result.error, /unavailable.*contact the organizer/i);
  assert.doesNotMatch(result.error, /\b1\b|slot|taken/i);
  assert.equal(flow.fetch.mock.callCount(), 0);
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM booking_payments WHERE booking_request_id=$1",
        [flow.bookingId],
      )
    ).rows[0].n,
    0,
  );
});

test("a late capture after verified expiry keeps a competing reservation and requires review", async (t) => {
  const { config } = await import("../src/env.js");
  const previous = config.VENUE_SLOT_RULES_ENABLED;
  config.VENUE_SLOT_RULES_ENABLED = "true";
  t.after(() => {
    config.VENUE_SLOT_RULES_ENABLED = previous;
  });
  const venue = randomUUID();
  const version = await insertVenueFixture(db, {
    id: venue,
    organizer_id: testOrganizerId,
    slug: `late-${venue}`,
    name: "Late payment hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  });
  await pool.query("UPDATE venues SET max_simultaneous_events=1 WHERE id=$1", [
    venue,
  ]);

  const flow = await settlementFixture(t, async (bookingId) => {
    const day = (
      await pool.query(
        "SELECT id FROM event_days WHERE booking_request_id=$1 ORDER BY event_date LIMIT 1",
        [bookingId],
      )
    ).rows[0].id;
    await pool.query(
      "UPDATE event_days SET venue_kind='separate' WHERE id=$1",
      [day],
    );
    await insertDayVenueFixture(db, {
      event_day_id: day,
      venue_id: venue,
      added_by: "customer",
    });
  });

  await flow.start();

  const expired = () => ({
    ...flow.session,
    status: "EXPIRED",
    payment_id: null,
  });

  flow.provider.lookupSession = () =>
    Response.json({ ...expired(), status: "ACTIVE" });
  await read(await bookingWebhook("payment_session.expired", expired()), 503);
  assert.equal(
    (
      await pool.query(
        "SELECT state FROM venue_reservations WHERE booking_request_id=$1",
        [flow.bookingId],
      )
    ).rows[0].state,
    "held",
  );
  flow.provider.lookupSession = () => Response.json(expired());
  await read(await bookingWebhook("payment_session.expired", expired()), 200);
  assert.equal(
    (
      await pool.query(
        "SELECT state FROM venue_reservations WHERE booking_request_id=$1",
        [flow.bookingId],
      )
    ).rows[0].state,
    "released",
  );

  const other = await fixture(false);
  await pool.query(
    `INSERT INTO venue_reservations (organizer_id,booking_request_id,event_day_id,venue_id,venue_version_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes,state)
     VALUES ($1,$2,$3,$4,$5,'2099-01-01 08:00Z','2099-01-01 10:00Z',0,0,'secured')`,
    [testOrganizerId, other.bookingId, other.friday, venue, version.version_id],
  );
  flow.provider.lookupSession = () => Response.json(flow.session);
  await flow.completed();
  assert.equal((await flow.paymentRow()).review_reason, "venue_unavailable");
  assert.equal((await flow.paymentRow()).status, "paid");
  assert.equal(await flow.confirmationCount(), 0);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT state FROM venue_reservations WHERE booking_request_id=$1",
        [flow.bookingId],
      )
    ).rows,
    [{ state: "released" }],
  );
  assert.equal((await flow.quote()).quotation.payment.unappliedMinor, 200000);
});

for (const order of ["webhook first", "lookup first", "overlap"] as const) {
  test(`booking settlement records one receipt and confirms once with ${order}`, async (t) => {
    const flow = await settlementFixture(t);
    assert.equal(
      (await flow.start()).checkoutUrl,
      flow.session.payment_link_url,
    );
    await flow.quote(otherCookie, 404);
    assert.equal(flow.fetch.mock.callCount(), 1);

    if (order === "webhook first") {
      assert.deepEqual(await flow.completed(), { received: true });
      assert.equal((await flow.paymentRow()).status, "paid");
    } else if (order === "lookup first") {
      const { quotation } = await flow.quote();
      assert.equal(quotation.payment.dueMinor, 0);
      await flow.completed();
    } else {
      const lookupPayment = flow.provider.lookupPayment;
      let arrivals = 0;
      let release!: () => void;

      const bothFetching = new Promise<void>((resolve) => {
        release = resolve;
      });

      flow.provider.lookupPayment = async (signal) => {
        if (++arrivals === 2) release();

        await Promise.race([
          bothFetching,
          new Promise<never>((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          }),
        ]);

        return lookupPayment();
      };
      await Promise.all([flow.quote(), flow.completed()]);
      assert.equal(arrivals, 2);
    }

    const { quotation } = await flow.quote();
    assert.equal(quotation.payment.dueMinor, 0);
    await flow.assertSettlement(null, 1);
  });
}

test("booking completion retries while its provider session is active", async (t) => {
  const flow = await settlementFixture(t);
  await flow.start();
  const created = new Date().toISOString();
  const lookupSession = flow.provider.lookupSession;

  const recorded = async () =>
    (
      await pool.query(
        "SELECT processed_at IS NOT NULL AS processed FROM xendit_webhook_events WHERE resource_id=$1",
        [flow.session.payment_session_id],
      )
    ).rows;

  flow.provider.lookupSession = () =>
    Response.json({
      ...flow.session,
      status: "ACTIVE",
      payment_id: null,
      payment_request_id: null,
    });
  await flow.completed(503, created);
  assert.deepEqual(await recorded(), [{ processed: false }]);
  assert.equal((await flow.paymentRow()).status, "pending");

  flow.provider.lookupSession = lookupSession;
  await flow.completed(200, created);
  await flow.completed(200, created);
  assert.deepEqual(await recorded(), [{ processed: true }]);
  await flow.assertSettlement(null, 1);
});

test("owned quotation lookup ignores missing and mismatched evidence, then recovers from provider outage", async (t) => {
  const flow = await settlementFixture(t);
  await flow.start();

  const realSession = flow.provider.lookupSession;
  const realPayment = flow.provider.lookupPayment;

  const pending = async () => {
    const { quotation } = await flow.quote();
    assert.equal(quotation.payment.dueMinor, 200_000);
    assert.equal((await flow.paymentRow()).status, "pending");
    assert.equal(await flow.confirmationCount(), 0);
  };

  flow.provider.lookupSession = () =>
    Response.json({ ...flow.session, business_id: "other-business" });
  await pending();
  flow.provider.lookupSession = () =>
    Response.json({ ...flow.session, payment_id: null });
  await pending();
  assert.equal(
    flow.fetch.mock.callCount(),
    3,
    "invalid sessions stop before payment fetch",
  );

  flow.provider.lookupSession = () =>
    Response.json({ ...flow.session, payment_request_id: null });
  await pending();

  flow.provider.lookupSession = realSession;
  flow.provider.lookupPayment = async () => new Response(null, { status: 404 });
  await pending();
  flow.provider.lookupPayment = async () =>
    Response.json({
      ...(await (await realPayment()).json()),
      request_amount: 2_001,
    });
  await pending();
  flow.provider.lookupPayment = async () =>
    Response.json({
      ...(await (await realPayment()).json()),
      payment_request_id: randomUUID(),
    });
  await pending();
  flow.provider.lookupPayment = async () => new Response(null, { status: 503 });
  await pending();
  await flow.completed(503);
  assert.equal((await flow.paymentRow()).status, "pending");
  const notices = await pool.query(
    "SELECT id FROM notifications WHERE source_event_id=$1",
    [flow.session.reference_id],
  );
  assert.equal(notices.rowCount, 0);

  flow.provider.lookupPayment = realPayment;
  assert.equal((await flow.quote()).quotation.payment.dueMinor, 0);
  await flow.completed();
  await flow.assertSettlement(null, 1);
});

test("completed webhook cannot settle a payment from a different checkout", async (t) => {
  const flow = await settlementFixture(t);
  await flow.start();

  const paymentFromAnotherCheckout = {
    ...(await (await flow.provider.lookupPayment()).json()),
    payment_id: randomUUID(),
    payment_request_id: randomUUID(),
  };
  // The unrelated payment is valid in its own right and matches the amount.
  flow.provider.lookupPayment = async () =>
    Response.json(paymentFromAnotherCheckout);

  await flow.completed(200, undefined, {
    payment_id: paymentFromAnotherCheckout.payment_id,
    payment_request_id: paymentFromAnotherCheckout.payment_request_id,
  });
  flow.provider.lookupSession = () =>
    Response.json({
      ...flow.session,
      reference_id: randomUUID(),
      status: "ACTIVE",
      payment_id: null,
    });
  await flow.completed();
  const events = await pool.query(
    "SELECT count(*)::int AS count FROM xendit_webhook_events WHERE resource_id=$1 AND processed_at IS NOT NULL",
    [flow.session.payment_session_id],
  );
  assert.equal(events.rows[0].count, 2);
  assert.equal((await flow.paymentRow()).status, "pending");
  assert.equal(await flow.confirmationCount(), 0);
});

test("owned quotation lookup records a canceled checkout without a provider payment", async (t) => {
  const flow = await settlementFixture(t);
  await flow.start();
  assert.equal((await flow.paymentRow()).status, "pending");

  flow.provider.lookupSession = () =>
    Response.json({
      ...flow.session,
      status: "CANCELED",
      payment_id: null,
      payment_request_id: null,
    });

  const { quotation } = await flow.quote();
  assert.equal(quotation.payment.dueMinor, 200_000);
  assert.deepEqual(await flow.paymentRow(), {
    status: "canceled",
    paid_at: null,
    review_reason: null,
    xendit_session_id: flow.session.payment_session_id,
    xendit_payment_id: null,
  });
  assert.equal(flow.fetch.mock.callCount(), 2);
  assert.equal(await flow.confirmationCount(), 0);
});

test("closure before saving the checkout ID still permits recording a late capture for review", async (t) => {
  const flow = await settlementFixture(t);
  const lookupSession = flow.provider.lookupSession;

  const expired = () => ({
    ...flow.session,
    status: "EXPIRED",
    payment_id: null,
  });

  flow.provider.beforeSavingSession = async () => {
    assert.equal((await flow.paymentRow()).xendit_session_id, null);
    flow.provider.lookupSession = () =>
      Response.json({ ...expired(), reference_id: randomUUID() });
    await read(
      await bookingWebhook("payment_session.expired", {
        ...expired(),
        updated: flow.session.expires_at,
      }),
      200,
    );
    assert.equal((await flow.paymentRow()).status, "pending");

    flow.provider.lookupSession = () => Response.json(expired());
    await read(await bookingWebhook("payment_session.expired", expired()), 200);
    assert.equal((await flow.paymentRow()).status, "expired");
  };
  await flow.start(409);
  assert.equal((await flow.paymentRow()).xendit_session_id, null);
  await read(
    await call(
      `/booking-requests/${flow.bookingId}/cancel`,
      "PATCH",
      { reason: "Plans changed" },
      customerCookie,
    ),
    200,
  );
  const {
    rows: [closure],
  } = await pool.query<{ created_at: Date }>(
    "SELECT created_at FROM booking_request_status_history WHERE booking_request_id=$1 AND status='cancelled'",
    [flow.bookingId],
  );
  flow.capture.capture_timestamp = new Date(
    closure.created_at.getTime() + 1_000,
  ).toISOString();

  flow.provider.lookupSession = lookupSession;
  await flow.completed();
  await flow.quote();
  await flow.assertSettlement("booking_closed", 0);
});

test("processed booking webhook replay retries a rolled-back confirmation", async (t) => {
  const flow = await settlementFixture(t);
  await flow.start();
  await pool.query(`
    CREATE FUNCTION reject_test_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Injected delivery failure'; END $$;
    CREATE TRIGGER reject_test_confirmation BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.inquiry_milestone = 'booking_confirmed')
      EXECUTE FUNCTION reject_test_confirmation();
  `);

  const eventRows = async () =>
    (
      await pool.query(
        "SELECT id, processed_at IS NOT NULL AS processed FROM xendit_webhook_events WHERE resource_id=$1",
        [flow.session.payment_session_id],
      )
    ).rows;

  try {
    await flow.completed(503, "2026-12-01T00:00:00Z");
    await flow.assertSettlement(null, 0);
    assert.ok(
      (await workflow(flow.bookingId)).days.every(
        ({ status }) => status === "requested",
      ),
    );
  } finally {
    await pool.query(
      "DROP TRIGGER reject_test_confirmation ON messages; DROP FUNCTION reject_test_confirmation()",
    );
  }

  const processed = await eventRows();
  assert.equal(processed.length, 1);
  assert.equal(processed[0].processed, true);
  const providerCalls = flow.fetch.mock.callCount();
  await flow.completed(200, "2026-12-01T00:01:00Z");
  assert.deepEqual(await eventRows(), processed);
  assert.equal(flow.fetch.mock.callCount(), providerCalls);
  await flow.assertSettlement(null, 1);
});

test("explicit credit covers a lower revised deposit and confirms once after acceptance", async () => {
  const preceding = await deliver((await fixture()).bookingId);
  const { bookingId } = await fixture();
  const first = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 2_000 },
  });
  await answer(first.id, "accepted");
  const receipt = await recordPaidDownPayment(bookingId, first.id, 200_000);

  const revised = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 1_500 },
    autoConfirm: true,
    previousPaymentMinor: 200_000,
  });
  assert.equal(revised.payment.appliedCreditMinor, 200_000);
  assert.equal(revised.payment.dueMinor, 0);
  assert.equal(
    revised.payment.balanceMinor,
    revised.totalAmountMinor - 200_000,
  );
  assert.equal(revised.payment.canPay, false);

  const history = "/organizer-operations/quotations";
  const page = await read(await call(history + "?limit=1"), 200);
  assert.ok(page.totalBookings > 1);
  assert.deepEqual(
    page.quotations.map(({ id }: { id: string }) => id),
    [revised.id, first.id],
  );
  assert.equal(page.quotations[0].eventDate, revised.days[0].eventDate);
  assert.equal(page.quotations[0].dayCount, revised.days.length);
  assert.equal(page.quotations[0].amountMinor, revised.totalAmountMinor);
  assert.equal(page.quotations[0].displayExpiresAt, revised.expiresAt);
  assert.equal(page.quotations[1].displayExpiresAt, null);
  assert.ok(page.nextCursor);
  const nextPath =
    history + "?limit=1&cursor=" + encodeURIComponent(page.nextCursor);
  await read(await call(nextPath, "GET", undefined, foreignAdminCookie), 400);
  const next = await read(await call(nextPath), 200);
  assert.equal(next.totalBookings, page.totalBookings);
  assert.equal(next.quotations[0].id, preceding.id);
  assert.ok(
    next.quotations.every(
      (q: { inquiryId: string }) => q.inquiryId !== bookingId,
    ),
  );

  const detail = await read(await call(history + "/" + revised.id), 200);
  assert.equal(detail.expiresAt, revised.expiresAt);
  assert.equal(detail.downPaymentMinor, revised.downPaymentMinor);
  assert.deepEqual(detail.payment, revised.payment);
  assert.deepEqual(detail.days, revised.days);
  const old = await read(await call(history + "/" + first.id), 200);
  assert.equal(old.payment.paidMinor, 200_000);
  assert.equal(old.payment.appliedCreditMinor, 0);
  assert.equal(old.downPaymentMinor, first.downPaymentMinor);
  assert.equal(old.expiresAt, first.expiresAt);
  assert.notEqual(revised.customerResponse, "accepted");
  const awaiting = await workflow(bookingId);
  assert.ok(awaiting.days.every(({ status }) => status === "requested"));

  await answer(revised.id, "accepted");
  const acceptedPage = await read(await call(history + "?limit=1"), 200);
  assert.equal(acceptedPage.quotations[0].id, revised.id);
  assert.equal(acceptedPage.quotations[0].displayExpiresAt, null);
  const confirmed = await workflow(bookingId);
  assert.ok(confirmed.days.every(({ status }) => status === "scheduled"));
  const { rows } = await pool.query(
    "SELECT booking_quotation_id, amount_minor FROM booking_payments WHERE id = $1",
    [receipt],
  );
  assert.equal(rows[0]?.booking_quotation_id, first.id);
  assert.equal(Number(rows[0]?.amount_minor), 200_000);
});

test("one booking confirmation schedules both days and concurrent retries deliver once", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const quotation = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "percentage", value: 25 },
  });
  assert.equal(quotation.totalAmountMinor, 1_100_000);
  assert.equal(quotation.downPaymentMinor, 275_000);

  await confirm(bookingId, quotation.id, 409);
  const accepted = await answer(quotation.id, "accepted");
  assert.equal(accepted.quotation.canWithdraw, true);
  assert.equal(accepted.quotation.payment.dueMinor, 275_000);
  await confirm(bookingId, quotation.id, 409);
  await recordPaidDownPayment(bookingId, quotation.id, 275_000);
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

test("accepted quote withdrawal pauses for live checkout and resumes after partial payment checkout closes", async (t) => {
  const { bookingId } = await fixture();
  const quote = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 2_000 },
  });
  await answer(quote.id, "accepted");
  await recordPaidDownPayment(bookingId, quote.id, 100_000);

  const providerSession = randomUUID();
  const businessId = "booking-payments-test";
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO booking_payments (
       organizer_id, booking_request_id, booking_quotation_id, amount_minor,
       currency, checkout_expires_at, xendit_session_id, xendit_business_id
     )
     SELECT organizer_id, id, $2, 100000, 'PHP',
       clock_timestamp() + interval '15 minutes', $3, $4
     FROM booking_requests WHERE id = $1
     RETURNING id`,
    [bookingId, quote.id, providerSession, businessId],
  );

  const pending = bookingQuotationSchema.parse(
    (
      await read(
        await call(`/quotations/${quote.id}`, "GET", undefined, customerCookie),
        200,
      )
    ).quotation,
  );
  assert.equal(pending.payment.pendingCheckout, true);
  assert.equal(pending.payment.dueMinor, 100_000);
  assert.equal(pending.canWithdraw, false);
  await answer(quote.id, "withdraw", 409);

  await pool.query(
    "update booking_payments set checkout_expires_at=clock_timestamp() - interval '1 minute' where id=$1",
    [rows[0]!.id],
  );
  await answer(quote.id, "withdraw", 409);

  const { config } = await import("../src/env.js");
  const originalSecret = config.XENDIT_SECRET_KEY;
  config.XENDIT_SECRET_KEY = "test-secret";
  t.after(() => {
    config.XENDIT_SECRET_KEY = originalSecret;
  });

  const fetchCheckout = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      reference_id: rows[0]!.id,
      payment_session_id: providerSession,
      business_id: businessId,
      amount: 1_000,
      currency: "PHP",
      session_type: "PAY",
      mode: "PAYMENT_LINK",
      status: "EXPIRED",
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    }),
  );

  const listCutoff = async () => {
    const { quotations } = await read(
      await call("/organizer-operations/quotations?limit=1"),
      200,
    );
    assert.equal(quotations[0]?.id, quote.id);

    return quotations[0]?.displayExpiresAt;
  };

  assert.equal(await listCutoff(), null);
  assert.equal(fetchCheckout.mock.callCount(), 0);
  const stored = await pool.query(
    "select status from booking_payments where id=$1",
    [rows[0]!.id],
  );
  assert.equal(stored.rows[0]?.status, "pending");

  const organizerReceipt = await read(
    await call(`/organizer-operations/quotations/${quote.id}`),
    200,
  );
  assert.equal(fetchCheckout.mock.callCount(), 1);
  assert.equal(organizerReceipt.payment.pendingCheckout, false);
  const closed = bookingQuotationSchema.parse(
    (
      await read(
        await call(`/quotations/${quote.id}`, "GET", undefined, customerCookie),
        200,
      )
    ).quotation,
  );
  assert.equal(closed.payment.pendingCheckout, false);
  assert.equal(closed.canWithdraw, true);
  assert.equal(await listCutoff(), quote.expiresAt);

  await recordPaidDownPayment(bookingId, quote.id, 100_000);
  const covered = bookingQuotationSchema.parse(
    (
      await read(
        await call(`/quotations/${quote.id}`, "GET", undefined, customerCookie),
        200,
      )
    ).quotation,
  );
  assert.equal(covered.payment.dueMinor, 0);
  assert.equal(covered.canWithdraw, false);
  assert.equal(await listCutoff(), null);
  await answer(quote.id, "withdraw", 409);
});

test("a fully credited revised deposit closes withdrawal before booking confirmation", async () => {
  const { bookingId } = await fixture();
  const original = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 2_000 },
  });
  await answer(original.id, "accepted");
  await recordPaidDownPayment(bookingId, original.id, 200_000);
  const revised = await deliver(bookingId, undefined, [], undefined, {
    expiryDays: 7,
    downPayment: { type: "fixed", value: 1_500 },
    previousPaymentMinor: 200_000,
    autoConfirm: false,
  });

  const { quotation } = await answer(revised.id, "accepted");
  assert.equal(quotation.payment.appliedCreditMinor, 200_000);
  assert.equal(quotation.payment.dueMinor, 0);
  assert.equal(quotation.canWithdraw, false);
  await answer(revised.id, "withdraw", 409);
  await confirm(bookingId, revised.id);
});

test("required deposit expiry blocks withdrawal while no-deposit acceptance remains withdrawable", async (t) => {
  const required = await fixture();
  const depositQuote = await deliver(
    required.bookingId,
    undefined,
    [],
    undefined,
    {
      expiryDays: 1,
      downPayment: { type: "fixed", value: 2_000 },
    },
  );

  const response = await answer(depositQuote.id, "accepted");

  assert.ok(response.quotation.evaluatedAt);

  const history = await read(
    await call(
      `/booking-requests/${required.bookingId}/quotations`,
      "GET",
      undefined,
      customerCookie,
    ),
    200,
  );

  assert.ok(history.currentOffer?.evaluatedAt);

  const noDeposit = await fixture();
  const acceptedQuote = await deliver(
    noDeposit.bookingId,
    undefined,
    [],
    undefined,
    {
      expiryDays: 1,
      downPayment: null,
    },
  );
  await answer(acceptedQuote.id, "accepted");

  const { bookingQuotationDto } =
    await import("../src/services/quotations/booking-quotation.js");
  const { respondQuotationService } =
    await import("../src/services/quotations/respond-quotation.js");
  const afterDeadline =
    Math.max(
      Date.parse(depositQuote.expiresAt!),
      Date.parse(acceptedQuote.expiresAt!),
    ) + 1;

  const clock = t.mock.method(Date, "now", () => afterDeadline);

  try {
    const expired = await bookingQuotationDto(db, depositQuote.id, {
      includeCheckoutClock: true,
    });

    assert.equal(expired?.evaluatedAt, new Date(afterDeadline).toISOString());
    assert.equal(expired?.payment.canPay, false);
    assert.equal(expired?.canWithdraw, false);
    assert.equal(expired?.customerResponse, "accepted");

    const blocked = await respondQuotationService(db, depositQuote.id, customerId, {
      action: "withdraw",
      message: null,
    });

    assert.ok("status" in blocked);
    assert.equal(blocked.status, 409);
    assert.equal((await bookingQuotationDto(db, acceptedQuote.id))?.canWithdraw, true);

    const withdrawn = await respondQuotationService(db, acceptedQuote.id, customerId, {
      action: "withdraw",
      message: null,
    });

    assert.ok("withdrawnAt" in withdrawn && withdrawn.withdrawnAt);
  } finally {
    clock.mock.restore();
  }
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
    await reviseServiceFixture(db, serviceId, { base_price_minor: 700000 });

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
        [595_000, 500_000],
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
      await reviseServiceFixture(db, serviceId, { base_price_minor: 500000 });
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

  const edits: Record<string, Partial<Pick<EventDayPlan,
    "startsAt" | "endsAt" | "guestCount" | "setup" | "venueId" | "packageId" | "services" | "notes"
  >>> = {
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
      await insertDayServiceFixture(db, {
        event_day_id: friday,
        service_id: secondServiceId,
        added_by: "organizer",
      });

    if (scenario === "catalog price change") {
      await insertDayPackageFixture(db, {
        event_day_id: friday,
        package_id: packageId,
        added_by: "organizer",
      });
      await insertDayVenueFixture(db, {
        event_day_id: friday,
        venue_id: venueId,
        added_by: "organizer",
      });
    }

    const original = await deliver(bookingId, friday, [5000, -1000]);
    await answer(original.id, "accepted");
    await confirm(bookingId, original.id);
    await reviseServiceFixture(db, serviceId, { base_price_minor: 700000 });

    try {
      if (scenario === "catalog price change") {
        await revisePackageFixture(db, packageId, { price: 3000 });
        await reviseVenueFixture(db, venueId, { fixed_price_pesos: 1500 });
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
        await revisePackageFixture(db, packageId, { price: 2000 });
        await reviseVenueFixture(db, venueId, { fixed_price_pesos: 1000 });
      }

      await reviseServiceFixture(db, serviceId, { base_price_minor: 500000 });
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

for (const omitMaterialScope of [false, true]) {
  test(`day Notes preserve the confirmed plan and ${omitMaterialScope ? "an earlier" : "a new"} issued quotation`, async () => {
    const { bookingId, friday } = await fixture();

    const quote = await deliver(
      bookingId,
      undefined,
      [],
      (items) => items,
      { downPayment: null, expiryDays: null },
      false,
      omitMaterialScope,
    );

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

    const readIssuedSection = async () =>
      (
        await pool.query(
          `select day_snapshot from event_days_quotations
         where booking_quotation_id=$1 and event_day_id=$2`,
          [quote.id, friday],
        )
      ).rows[0].day_snapshot;

    const before = await workflow(bookingId);
    const snapshot = await readIssuedSection();
    assert.equal(Boolean(snapshot.materialScopeRevision), !omitMaterialScope);
    assert.deepEqual((await save(plan)).dayDecisions, before.dayDecisions);

    const edited = inquiryWorkflowSchema.parse(
      await save({ ...plan, notes: "Loading dock closes at 5" }),
    );
    assert.deepEqual(edited.dayDecisions, before.dayDecisions);
    assert.equal(
      edited.days.find(({ id }) => id === friday)?.notes,
      "Loading dock closes at 5",
    );
    assert.equal(await storedQuotationStatus(quote.id), "sent");
    await answer(quote.id, "accepted");

    assert.deepEqual(
      (await save({ ...plan, notes: "Call on arrival" })).dayDecisions,
      before.dayDecisions,
    );
    assert.deepEqual(await readIssuedSection(), snapshot);
    await confirm(bookingId, quote.id);
  });
}

test("changing Notes together with a material field still outdates the sent quotation", async () => {
  const { bookingId, friday } = await fixture();
  const quote = await deliver(bookingId);
  const state = await workflow(bookingId);

  const day = state.days.find(({ id }) => id === friday);

  assert.ok(day);

  const changed = inquiryWorkflowSchema.parse(
    await changeDay(bookingId, {
      kind: "save_day",
      eventDayId: friday,
      day: {
        date: day.date,
        startsAt: day.startsAt,
        endsAt: day.endsAt,
        guestCount: 25,
        venueId: day.venueId,
        packageId: day.packageId,
        setup: day.setup,
        notes: "Call on arrival",
        services: [{ serviceId, requestedHours: 6 }],
      },
    }),
  );

  assert.equal(
    changed.dayDecisions.find(({ eventDayId }) => eventDayId === friday)
      ?.confirmedAt,
    null,
  );
  assert.equal(await storedQuotationStatus(quote.id), "outdated");
  await answer(quote.id, "accepted", 409);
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

test("editing a selected private package creates versions and preserves its day and sent quote", async () => {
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
  assert.notEqual(noOp.package.updatedAt, pkg.updatedAt);
  await save(60, noOp.package.updatedAt);
  assert.equal(await storedQuotationStatus(quote.id), "sent");
  const state = await workflow(bookingId);

  const day = state.days.find(({ id }) => id === friday)!;

  assert.equal(day.packageMaxGuests, 50);
  assert.ok(state.dayDecisions[0].confirmedAt);
  const updated = inquiryWorkflowSchema.parse(
    await read(
      await call(`${inquiryPath(bookingId)}/use-latest-version`, "POST", {
        eventDayId: friday,
        kind: "package",
        itemId: pkg.id,
        expectedDayUpdatedAt: day.updatedAt,
      }),
      200,
    ),
  );
  assert.equal(
    updated.days.find(({ id }) => id === friday)?.packageMaxGuests,
    60,
  );
  assert.equal(updated.dayDecisions[0].confirmedAt, null);
  assert.equal(await storedQuotationStatus(quote.id), "sent");
});

test("saved add-on and venue time changes invalidate day confirmation and create quotation reviews", async () => {
  const { bookingId, friday } = await fixture();

  const venue = (
    await insertVenueFixture(db, {
      organizer_id: testOrganizerId,
      name: "Review venue",
      slug: "choices-review",
      included_minutes: 300,
      fixed_price_pesos: 1000,
      published_at: new Date(),
    }).then((row) => ({ rows: [row] }))
  ).rows[0].id;

  const pkg = (
    await insertPackageFixture(db, {
      organizer_id: testOrganizerId,
      name: "Review package",
      slug: "choices-review",
      max_guests: 50,
      price: 1000,
      addons: JSON.stringify([
        { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 100000 },
        {
          id: "guest",
          label: "Extra guest",
          unit: "guest",
          priceMinor: 5000,
        },
      ]),
    }).then((row) => ({ rows: [row] }))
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
    await insertPackageFixture(db, {
      id: pkg,
      organizer_id: testOrganizerId,
      name: `Bundle for ${scenario}`,
      slug: pkg,
      max_guests: 50,
      price: 1000,
      addons: JSON.stringify(addons),
    });
    await insertVenueFixture(db, {
      id: venue,
      organizer_id: testOrganizerId,
      name: `Venue for ${scenario}`,
      slug: venue,
      included_minutes: 120,
      fixed_price_pesos: 500,
      overtime_rate_minor: 25000,
      published_at: new Date(),
    });
    await pool.query("update event_days set guest_count=55 where id=$1", [
      friday,
    ]);
    await insertDayPackageFixture(db, {
      event_day_id: friday,
      package_id: pkg,
      added_by: "customer",
      addon_quantities: JSON.stringify(choices),
    });
    await insertDayVenueFixture(db, {
      event_day_id: friday,
      venue_id: venue,
      added_by: "customer",
      excess_minutes: 90,
    });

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

    await revisePackageFixture(db, pkg, {
      price: 2000,
      addons: JSON.stringify(
        addons.map((addon) => ({ ...addon, priceMinor: addon.priceMinor * 2 })),
      ),
    });
    await reviseVenueFixture(db, venue, {
      fixed_price_pesos: 1000,
      overtime_rate_minor: 50000,
    });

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
      expected.set("package:guests:", [6, 5000, 30000]);
      expected.set(`package:hours:${hour}`, [3, 10000, 30000]);
      expected.delete(`package:item:${removed}`);
      expected.set(`package:item:${newItem}`, [1, 40000, 40000]);
    } else if (scenario === "overtime quantity changed") {
      expected.set("venue:overtime:", [3, 25000, 75000]);
    } else if (scenario === "overtime removed") {
      expected.delete("venue:overtime:");
    }

    assert.deepEqual(actual, expected);
    assert.equal(prep.items.length, expected.size);
  });
}

for (const bundled of [false, true]) {
  for (const changed of [false, true]) {
    test(`a moved ${bundled ? "included" : "standalone"} service ${changed ? "updates add-ons" : "keeps agreed add-ons"}`, async () => {
      const { bookingId, friday, saturday } = await fixture();
      const service = randomUUID();
      const fountain = randomUUID();
      const album = randomUUID();
      const removed = randomUUID();
      const added = randomUUID();
      const unchanged = randomUUID();
      const choices = [
        { addonId: fountain, quantity: 2 },
        { addonId: album, quantity: 1 },
        { addonId: removed, quantity: 1 },
        { addonId: unchanged, quantity: 2 },
      ];
      await insertServiceFixture(db, {
        id: service,
        organizer_id: testOrganizerId,
        slug: service,
        name: "Photography",
        description: "Photography service",
        pricing_mode: "fixed",
        base_price_minor: 100000,
        addons: JSON.stringify([
          { id: fountain, label: "Fountain", unit: "item", priceMinor: 10000 },
          { id: album, label: "Album", unit: "item", priceMinor: 20000 },
          { id: removed, label: "Print", unit: "item", priceMinor: 30000 },
          { id: added, label: "Guestbook", unit: "item", priceMinor: 40000 },
          { id: unchanged, label: "Frames", unit: "item", priceMinor: 7000 },
        ]),
      });
      await pool.query(
        "delete from event_days_services where event_day_id=$1",
        [friday],
      );
      await insertDayServiceFixture(db, {
        event_day_id: friday,
        service_id: service,
        added_by: "customer",
        addon_quantities: JSON.stringify(choices),
      });

      if (bundled) {
        const pkg = randomUUID();
        await insertPackageFixture(db, {
          id: pkg,
          organizer_id: testOrganizerId,
          slug: pkg,
          name: "Photography package",
          price: 1000,
          max_guests: 50,
        });
        await insertPackageServiceFixture(db, {
          organizer_id: testOrganizerId,
          package_id: pkg,
          service_id: service,
        });
        await insertDayPackageFixture(db, {
          event_day_id: friday,
          package_id: pkg,
          added_by: "customer",
        });
      }

      const original = await deliver(bookingId, friday, [5000, -1000]);
      await answer(original.id, "accepted");
      await confirm(bookingId, original.id);
      const replacement = await organizerMove(bookingId, friday, "2099-01-03", [
        {
          serviceId: service,
          addonQuantities: changed
            ? [
                { addonId: fountain, quantity: 1 },
                { addonId: album, quantity: 3 },
                { addonId: added, quantity: 1 },
                { addonId: unchanged, quantity: 2 },
              ]
            : [...choices].reverse(),
        },
      ]);
      const prep = await preparation(bookingId, replacement);

      const lines = prep.items.map(({ item }) => item);

      const extras = new Map(
        lines
          .filter((item) => item.serviceId === service && item.part === "item")
          .map((item) => [item.addonId, [item.quantity, item.fixedPriceMinor]]),
      );

      assert.deepEqual(extras.get(fountain), changed ? [1, 10000] : [2, 20000]);
      assert.deepEqual(extras.get(album), changed ? [3, 60000] : [1, 20000]);
      assert.deepEqual(extras.get(removed), changed ? undefined : [1, 30000]);
      assert.deepEqual(extras.get(added), changed ? [1, 40000] : undefined);
      assert.deepEqual(extras.get(unchanged), [2, 14000]);
      assert.equal(
        lines.find((item) => item.type === "fee")?.fixedPriceMinor,
        5000,
      );
      assert.equal(
        lines.find((item) => item.type === "discount")?.fixedPriceMinor,
        1000,
      );

      const base = lines.find(
        (item) => item.serviceId === service && item.part === "base",
      );

      if (bundled) assert.equal(base, undefined);
      else assert.equal(base?.fixedPriceMinor, 100000);

      await read(
        await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
          eventDayId: replacement,
          expectedScopeRevision: prep.expectedScopeRevision,
          expectedPricingRevision: prep.expectedPricingRevision,
          expectedDayUpdatedAt: prep.expectedDayUpdatedAt,
          currentOffer: prep.currentOffer,
          expectedDraftRevision: prep.draft?.revision ?? null,
          revisionReason: null,
          reviewed: true,
          items: lines,
        }),
        200,
      );
      const reopened = await preparation(bookingId, replacement);
      assert.ok(reopened.draft);

      const amounts = (items: QuotationItemInput[]) =>
        items.map((item) => [
          item.type,
          item.serviceId,
          item.part,
          item.addonId,
          item.quantity,
          item.unitPriceMinor,
          item.fixedPriceMinor,
        ]);

      assert.deepEqual(amounts(reopened.draft.items), amounts(lines));
      const next = await deliver(bookingId);
      const customer = bookingQuotationSchema.parse(
        (
          await read(
            await call(
              `/quotations/${next.id}`,
              "GET",
              undefined,
              customerCookie,
            ),
            200,
          )
        ).quotation,
      );

      const customerDay = customer.days.find(
        (day) => day.eventDayId === replacement,
      );

      assert.ok(customerDay);
      assert.deepEqual(amounts(customerDay.items), amounts(lines));
      assert.equal(
        customer.totalAmountMinor,
        original.totalAmountMinor + (changed ? 40000 : 0),
      );

      const originalOtherDay = original.days.find(
        (day) => day.eventDayId === saturday,
      );

      const nextOtherDay = next.days.find((day) => day.eventDayId === saturday);

      assert.ok(originalOtherDay && nextOtherDay);
      assert.equal(
        nextOtherDay.totalAmountMinor,
        originalOtherDay.totalAmountMinor,
      );
      assert.deepEqual(
        amounts(nextOtherDay.items),
        amounts(originalOtherDay.items),
      );
      const previous = bookingQuotationSchema.parse(
        (
          await read(
            await call(
              `/quotations/${original.id}`,
              "GET",
              undefined,
              customerCookie,
            ),
            200,
          )
        ).quotation,
      );

      const historicalAmounts = (quote: typeof original) =>
        quote.days.map(({ eventDayId, totalAmountMinor, items }) => ({
          eventDayId,
          totalAmountMinor,
          items,
        }));

      assert.equal(previous.totalAmountMinor, original.totalAmountMinor);
      assert.deepEqual(
        historicalAmounts(previous),
        historicalAmounts(original),
      );
    });
  }
}

test("the first quote prices a fixed service for any number of guests", async () => {
  const { bookingId, friday } = await fixture();
  const fixedService = randomUUID();
  await insertServiceFixture(db, {
    id: fixedService,
    organizer_id: testOrganizerId,
    slug: fixedService,
    name: "Large fixed service",
    description: "A fixed service",
    pricing_mode: "fixed",
    base_price_minor: 100000,
  });
  await pool.query("update event_days set guest_count=150 where id=$1", [
    friday,
  ]);
  await pool.query("delete from event_days_services where event_day_id=$1", [
    friday,
  ]);
  await insertDayServiceFixture(db, {
    event_day_id: friday,
    service_id: fixedService,
    added_by: "customer",
  });
  const prepared = await preparation(bookingId, friday);
  const estimate = priceBookingDay({
    guestCount: 150,
    package: null,
    packageAddons: [],
    venue: null,
    services: [
      {
        id: fixedService,
        name: "Large fixed service",
        pricingMode: "fixed",
        basePriceMinor: 100000,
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
  await insertDayVenueFixture(db, {
    event_day_id: friday,
    venue_id: venueId,
    added_by: "customer",
  });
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
  await insertQuoteItemFixture(db, {
    id: lineId,
    quotation_id: sectionId,
    item_type: "venue",
    venue_id: venueId,
    name: "Hall",
    fixed_price_minor: 100000,
    sort_order: 0,
  });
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
  await insertPackageFixture(db, {
    id: pkg,
    organizer_id: testOrganizerId,
    slug: pkg,
    name: "Legacy venue package",
    max_guests: 50,
    price: 1000,
    venue_id: venueId,
  });
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: pkg,
    added_by: "customer",
  });
  await insertDayVenueFixture(db, {
    event_day_id: friday,
    venue_id: venueId,
    added_by: "customer",
  });

  // Send while the venue is treated as separate, then reproduce the legacy
  // shape with the package's own venue already charged in the agreed quote.
  await revisePackageFixture(db, pkg, { venue_id: null });
  const sent = await deliver(bookingId);
  await answer(sent.id, "accepted");
  await confirm(bookingId, sent.id);
  await revisePackageFixture(db, pkg, { venue_id: venueId });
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
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: packageId,
    added_by: "customer",
    addon_quantities: JSON.stringify(choices),
  });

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

test("an add-on changed to per guest remains pinned until the day uses the latest version", async () => {
  const { bookingId, friday } = await fixture();
  const pkg = randomUUID();
  const addon = { id: randomUUID(), label: "Souvenirs", priceMinor: 5000 };
  await insertPackageFixture(db, {
    id: pkg,
    organizer_id: testOrganizerId,
    slug: pkg,
    name: "Changed add-on",
    max_guests: 500,
    price: 1000,
    addons: JSON.stringify([{ ...addon, unit: "item" }]),
  });
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: pkg,
    added_by: "customer",
    addon_quantities: JSON.stringify([{ addonId: addon.id, quantity: 2 }]),
  });
  assert.equal(
    (await preparation(bookingId, friday)).unavailablePackageAddonCount,
    0,
  );

  await revisePackageFixture(db, pkg, {
    addons: JSON.stringify([{ ...addon, unit: "guest" }]),
  });

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday);

  assert.equal(day?.unavailablePackageAddonCount, 0);
  assert.equal(day?.packageAddons[0].quantity, 2);
  const updated = inquiryWorkflowSchema.parse(
    await read(
      await call(`${inquiryPath(bookingId)}/use-latest-version`, "POST", {
        kind: "package",
        itemId: pkg,
        eventDayId: friday,
        expectedDayUpdatedAt: day!.updatedAt,
      }),
      200,
    ),
  );
  assert.deepEqual(
    updated.days.find(({ id }) => id === friday)?.packageAddons,
    [],
  );
});

test("a guest change updates the extras of a separate service", async () => {
  const { bookingId, saturday } = await fixture();
  const service = randomUUID();
  await insertServiceFixture(db, {
    id: service,
    organizer_id: testOrganizerId,
    slug: service,
    name: "Buffet",
    description: "A buffet",
    pricing_mode: "base_excess",
    base_price_minor: 100000,
    included_pax: 50,
    extra_pax_rate_minor: 1000,
  });
  await pool.query("update event_days set guest_count=150 where id=$1", [
    saturday,
  ]);
  await insertDayServiceFixture(db, {
    event_day_id: saturday,
    service_id: service,
    added_by: "customer",
  });
  await deliver(bookingId);

  const key = `service:${service}:guests:`;

  const unchangedKeys = async (guests: number) => {
    await pool.query("update event_days set guest_count=$2 where id=$1", [
      saturday,
      guests,
    ]);

    return (await preparation(bookingId, saturday)).unchangedExtraKeys ?? [];
  };

  assert.ok((await unchangedKeys(150)).includes(key));
  assert.ok(!(await unchangedKeys(160)).includes(key));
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
  await insertPackageFixture(db, {
    id: pkg,
    organizer_id: testOrganizerId,
    slug: pkg,
    name: "Revision package",
    max_guests: 50,
    price: 1000,
    addons: JSON.stringify([guestAddon, hourAddon]),
  });
  await pool.query("update event_days set guest_count=52 where id=$1", [
    saturday,
  ]);
  await insertDayPackageFixture(db, {
    event_day_id: saturday,
    package_id: pkg,
    added_by: "customer",
    addon_quantities: JSON.stringify([{ addonId: hourAddon.id, quantity: 1 }]),
  });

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

test("private package decision scope changes only when the day uses the latest terms", async () => {
  const { bookingId, friday } = await fixture(false);
  const id = randomUUID();
  await insertPackageFixture(db, {
    id: id,
    organizer_id: testOrganizerId,
    slug: `private-${id}`,
    name: "Private",
    price: 1000,
    max_guests: 50,
    package_type: "custom",
    custom_for_booking_request_id: bookingId,
    published_at: null,
  });
  await insertDayPackageFixture(db, {
    event_day_id: friday,
    package_id: id,
    added_by: "organizer",
  });
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: id,
    service_id: serviceId,
    included_minutes: 120,
    allow_extra_hours: true,
  });
  const before = (
    await pool.query("select public.event_day_decision_scope($1) as scope", [
      friday,
    ])
  ).rows[0].scope;
  await revisePackageFixture(db, id, {}, (terms) =>
    terms.map((term) => ({ ...term, included_minutes: 180 })),
  );
  assert.deepEqual(
    (
      await pool.query("select public.event_day_decision_scope($1) as scope", [
        friday,
      ])
    ).rows[0].scope,
    before,
  );

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday)!;

  await read(
    await call(`${inquiryPath(bookingId)}/use-latest-version`, "POST", {
      kind: "package",
      itemId: id,
      eventDayId: friday,
      expectedDayUpdatedAt: day.updatedAt,
    }),
    200,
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
  await Promise.all([
    insertPackageServiceFixture(db, {
      organizer_id: testOrganizerId,
      package_id: packageId,
      service_id: serviceId,
      included_minutes: 180,
      allow_extra_hours: true,
      sort_order: 2,
    }),
    insertPackageServiceFixture(db, {
      organizer_id: testOrganizerId,
      package_id: packageId,
      service_id: secondServiceId,
      included_minutes: null,
      allow_extra_hours: false,
      sort_order: 1,
    }),
  ]);

  try {
    const current = await db
      .selectFrom("packages")
      .select("current_version_id")
      .where("id", "=", packageId)
      .executeTakeFirstOrThrow();
    const rows = await loadPackageServices(db, [current.current_version_id]);
    assert.deepEqual(
      rows.map((row) => row.service_id),
      [secondServiceId, serviceId],
    );
    const pkg = await db
      .selectFrom(currentCatalog("packages", "packages"))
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
      pricingMode: service.service_pricing_mode,
      rateUnit: service.service_rate_unit,
      basePriceMinor: Number(service.service_base_price_minor),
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
    });
    assert.deepEqual(
      (await listOrganizerCatalog(db, testOrganizerId, true)).find(
        (row) => row.id === packageId,
      )?.includedServiceIds,
      [secondServiceId, serviceId],
    );
  } finally {
    await revisePackageFixture(db, packageId, {}, () => []);
  }
});

test("A2 A4 A15 A16: estimate, submit, day editor and quote agree", async () => {
  const suffix = randomUUID();
  const service = await insertServiceFixture(db, {
    slug: `shared-service-${suffix}`,
    name: "Shared catering",
    description: "Catering",
    pricing_mode: "base_excess",
    base_price_minor: 999900,
    included_pax: 50,
    extra_pax_rate_minor: 10000,
  });
  const pkg = await insertPackageFixture(db, {
    slug: `shared-package-${suffix}`,
    name: "Shared package",
    price: 1000,
    max_guests: 100,
  });
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    service_id: service.id,
  });

  async function booking() {
    const { bookingId, friday, saturday } = await fixture();
    await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });
    await db
      .deleteFrom("event_days_services")
      .where("event_day_id", "=", friday)
      .execute();
    await insertDayPackageFixture(db, {
      event_day_id: friday,
      package_id: pkg.id,
      added_by: "customer",
    });
    await insertDayServiceFixture(db, {
      event_day_id: friday,
      service_id: service.id,
      added_by: "customer",
      requested_pax: 60,
    });

    return { bookingId, friday };
  }

  // The estimate prices a public card; submit checks the same resolved terms.
  async function estimateAndSubmit() {
    const rows = await loadPackageServices(db, [
      (
        await db
          .selectFrom("packages")
          .select("current_version_id")
          .where("id", "=", pkg.id)
          .executeTakeFirstOrThrow()
      ).current_version_id,
    ]);
    const card = packageServiceCard(rows[0]);
    const terms = resolvePackageServiceTerms(card.standalone, card);
    const estimate = priceBookingDay({
      guestCount: 60,
      package: {
        id: pkg.id,
        name: "Shared package",
        priceMinor: 100000,
        includedGuests: 100,
        durationMinutes: null,
        addons: [],
        venueId: null,
        includedServiceIds: [service.id],
      },
      packageAddons: [],
      venue: null,
      services: [
        {
          id: service.id,
          name: card.name,
          ...terms,
          packageTerms: terms,
          requestedPax: 60,
        },
      ],
    });
    const choices = {
      packageId: pkg.id,
      guestCount: 60,
      services: [{ serviceId: service.id, requestedPax: 60 }],
    };

    const submitted = await db
      .transaction()
      .execute(async (trx) =>
        resolveCustomerDay(
          choices,
          await readBookingDayCatalog(trx, testOrganizerId, [choices], false),
        ),
      );

    assert.equal(submitted.addonError, null);

    return estimate.totalMinor;
  }

  async function quoted(day: { bookingId: string; friday: string }) {
    const { items } = await preparation(day.bookingId, day.friday);

    const amounts = items
      .filter(({ item }) => item.type === "service")
      .map(({ item }) => [item.part, item.fixedPriceMinor]);

    return amounts.filter(([, amount]) => amount);
  }

  async function editorRate(day: { bookingId: string; friday: string }) {
    const state = await workflow(day.bookingId);

    return state.days.find(({ id }) => id === day.friday)!.services[0]
      .extraPaxRateMinor;
  }

  const first = await booking();
  // 100,000 package + 10 guests x 10,000. The service's 999,900 is never added.
  assert.equal(await estimateAndSubmit(), 200000);
  assert.equal(await editorRate(first), 10000);
  assert.deepEqual(await quoted(first), [["guests", 100000]]);

  const sent = await deliver(first.bookingId);

  const sentItems = () =>
    pool.query(
      "select i.* from event_days_quotations_items i join event_days_quotations q on q.id=i.quotation_id where q.booking_quotation_id=$1 order by i.id",
      [sent.id],
    );

  const before = (await sentItems()).rows;
  await reviseServiceFixture(db, service.id, { extra_pax_rate_minor: 12000 });
  await revisePackageFixture(db, pkg.id, {});

  assert.deepEqual((await sentItems()).rows, before);
  assert.deepEqual(await quoted(first), [["guests", 100000]]);

  const later = await booking();
  assert.equal(await estimateAndSubmit(), 220000);
  assert.equal(await editorRate(later), 12000);
  assert.deepEqual(await quoted(later), [["guests", 120000]]);

  const state = await workflow(first.bookingId);
  await read(
    await call(`${inquiryPath(first.bookingId)}/use-latest-version`, "POST", {
      kind: "package",
      itemId: pkg.id,
      eventDayId: first.friday,
      expectedDayUpdatedAt: state.days.find(({ id }) => id === first.friday)!
        .updatedAt,
    }),
    200,
  );
  assert.equal(await editorRate(first), 12000);
  assert.deepEqual(await quoted(first), [["guests", 120000]]);
});

test("a package update that disallows requested extras keeps the old version", async () => {
  const { bookingId, friday, saturday } = await fixture();
  const suffix = randomUUID();
  const sound = await insertServiceFixture(db, {
    slug: `repin-sound-${suffix}`,
    name: "Included sound",
    description: "Included sound",
    pricing_mode: "base_excess",
    base_price_minor: 30000,
    included_pax: 50,
    included_minutes: 120,
    extra_pax_rate_minor: 10000,
    extra_hour_rate_minor: 100000,
  });
  const lights = await insertServiceFixture(db, {
    slug: `repin-lights-${suffix}`,
    name: "Separate lights",
    description: "Separate lights",
    pricing_mode: "base_excess",
    base_price_minor: 5000,
    included_minutes: 120,
    extra_hour_rate_minor: 1000,
  });
  const pkg = await insertPackageFixture(db, {
    slug: `repin-package-${suffix}`,
    name: "Extras package",
    price: 20000,
    max_guests: 100,
  });
  const own = {
    use_standalone_config: false,
    pricing_mode: "base_excess",
    base_price_minor: 0,
    included_pax: 50,
    included_minutes: 120,
    allow_extra_guests: true,
    extra_pax_rate_minor: 10000,
    allow_extra_hours: true,
    extra_hour_rate_minor: 100000,
  } as const;
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    service_id: sound.id,
    ...own,
  });

  const start = (await workflow(bookingId)).days.find(
    ({ id }) => id === friday,
  )!;

  const plan = {
    date: start.date,
    startsAt: start.startsAt,
    endsAt: start.endsAt,
    guestCount: 80,
    setup: null,
    notes: null,
    packageId: pkg.id,
    venueId: null,
  };

  const request = (requestedPax: number, requestedHours: number) =>
    changeDay(bookingId, {
      kind: "save_day",
      eventDayId: friday,
      day: {
        ...plan,
        services: [
          { serviceId: sound.id, requestedPax, requestedHours },
          { serviceId: lights.id, requestedHours: 4 },
        ],
      },
    });

  await request(80, 5);
  const sent = await deliver(bookingId);
  const basis = await preparation(bookingId, friday);
  await read(
    await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
      eventDayId: friday,
      expectedScopeRevision: basis.expectedScopeRevision,
      expectedPricingRevision: basis.expectedPricingRevision,
      expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
      currentOffer: basis.currentOffer,
      expectedDraftRevision: null,
      items: basis.items.map(({ item }) => item),
      revisionReason: "Prepare a replacement quotation",
      reviewed: false,
    }),
    200,
  );

  // Every row a repin could write, for both days.
  const stored = async () =>
    (
      await pool.query(
        `select jsonb_build_object(
          'booking', (select to_jsonb(b) from booking_requests b where b.id = $1),
          'days', (select jsonb_agg(to_jsonb(d) order by d.id) from event_days d where d.booking_request_id = $1),
          'packages', (select jsonb_agg(to_jsonb(p) order by p.event_day_id) from event_days_package p join event_days d on d.id = p.event_day_id where d.booking_request_id = $1),
          'services', (select jsonb_agg(to_jsonb(s) order by s.id) from event_days_services s join event_days d on d.id = s.event_day_id where d.booking_request_id = $1),
          'quotations', (select jsonb_agg(to_jsonb(q) order by q.id) from booking_quotations q where q.booking_request_id = $1),
          'sections', (select jsonb_agg(to_jsonb(x) order by x.id) from event_days_quotations x join booking_quotations q on q.id = x.booking_quotation_id where q.booking_request_id = $1),
          'items', (select jsonb_agg(to_jsonb(i) order by i.id) from event_days_quotations_items i join event_days_quotations x on x.id = i.quotation_id join booking_quotations q on q.id = x.booking_quotation_id where q.booking_request_id = $1),
          'audit', (select jsonb_agg(to_jsonb(a) order by a.id) from audit_events a where a.entity_id = $1 or a.inquiry_workflow_booking_id = $1)
        ) as state`,
        [bookingId],
      )
    ).rows[0].state;

  const total = async () =>
    (await preparation(bookingId, friday)).items.reduce(
      (sum, { item }) => sum + (item.fixedPriceMinor ?? 0),
      0,
    );

  const useLatest = async (status: number) => {
    const day = (await workflow(bookingId)).days.find(
      ({ id }) => id === friday,
    )!;

    return read(
      await call(`${inquiryPath(bookingId)}/use-latest-version`, "POST", {
        kind: "package",
        itemId: pkg.id,
        eventDayId: friday,
        expectedDayUpdatedAt: day.updatedAt,
      }),
      status,
    );
  };

  // Publishes a package version whose sound terms replace the previous ones.
  const publish = (
    sounds: Partial<Parameters<typeof insertPackageServiceFixture>[1]>,
  ) =>
    revisePackageFixture(db, pkg.id, {}, (terms) =>
      terms.map((term) =>
        term.service_id === sound.id
          ? ({ ...term, ...sounds } as typeof term)
          : term,
      ),
    );

  const follow = {
    use_standalone_config: true,
    pricing_mode: null,
    base_price_minor: null,
    included_pax: null,
    included_minutes: null,
    allow_extra_guests: false,
    extra_pax_rate_minor: null,
    allow_extra_hours: false,
    extra_hour_rate_minor: null,
  } as const;
  const noGuests = { allow_extra_guests: false, extra_pax_rate_minor: null };
  const noHours = { allow_extra_hours: false, extra_hour_rate_minor: null };
  const noExtras = { ...own, ...noGuests, ...noHours };
  const guests = "Included sound: Extra guests are not available.";
  const hours = "Included sound: Extra hours are not available.";

  const before = await stored();
  const oldTotal = await total();

  const reject = async (message: string) => {
    for (const attempt of ["first", "retry"]) {
      assert.equal((await useLatest(409)).error, message, attempt);
      assert.deepEqual(await stored(), before, `${message} (${attempt})`);
    }
  };

  await revisePackageFixture(db, pkg.id, { duration_minutes: 240 });
  await reject(
    "Included sound: Service time exceeds the package limit of 4 hours. Reduce its hours or add package time.",
  );

  await revisePackageFixture(db, pkg.id, { duration_minutes: null });
  await publish({ ...own, ...noGuests });
  await reject(guests);
  await publish({ ...own, ...noHours });
  await reject(hours);
  await publish(noExtras);
  await reject(`${guests} ${hours}`);

  // A following row takes the rates of the service version the package pins.
  await reviseServiceFixture(db, sound.id, { extra_pax_rate_minor: null });
  await publish(follow);
  await reject(guests);
  await reviseServiceFixture(db, sound.id, {
    extra_pax_rate_minor: 10000,
    extra_hour_rate_minor: null,
  });
  await publish(follow);
  await reject(hours);
  assert.equal(await total(), oldTotal);

  // A separately chosen service that the new version includes follows its terms.
  await publish(own);
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    service_id: lights.id,
    included_minutes: 120,
    allow_extra_hours: false,
  });
  await reject("Separate lights: Extra hours are not available.");

  // A compatible version applies its new price and terms.
  const sentItems = async () =>
    (
      await pool.query(
        "select i.* from event_days_quotations_items i join event_days_quotations x on x.id = i.quotation_id where x.booking_quotation_id = $1 order by i.id",
        [sent.id],
      )
    ).rows;

  const offered = await sentItems();

  const compatible = await revisePackageFixture(
    db,
    pkg.id,
    { price: 21000 },
    (terms) =>
      terms
        .filter((term) => term.service_id === sound.id)
        .map((term) => ({ ...term, extra_pax_rate_minor: "12000" })),
  );

  const updated = inquiryWorkflowSchema.parse(await useLatest(200));

  const updatedDay = updated.days.find(({ id }) => id === friday)!;

  assert.equal(updatedDay.packageVersionId, compatible);
  assert.deepEqual(
    updatedDay.services
      .filter(({ serviceId }) => serviceId === sound.id)
      .map(({ requestedPax, requestedHours }) => [
        requestedPax,
        requestedHours,
      ]),
    [[80, 5]],
  );
  assert.equal((await preparation(bookingId, friday)).draft, null);
  // Price rose ₱1,000 and 30 extra guests rose ₱20 each.
  assert.equal(await total(), oldTotal + 100000 + 30 * 2000);
  assert.deepEqual(await sentItems(), offered);
  assert.deepEqual(
    (await stored()).days.find((day: any) => day.id === saturday),
    before.days.find((day: any) => day.id === saturday),
  );

  // Lowering the requests to the included amounts lets a strict version apply.
  const strict = await publish(noExtras);
  await useLatest(409);
  await request(50, 2);
  const lowered = inquiryWorkflowSchema.parse(await useLatest(200));
  assert.equal(
    lowered.days.find(({ id }) => id === friday)?.packageVersionId,
    strict,
  );
});

test("planning and quotation reject an overlong included service with no charge", async () => {
  const { bookingId, friday, saturday } = await fixture();
  await changeDay(bookingId, { kind: "remove_day", eventDayId: saturday });

  const pkg = await insertPackageFixture(db, {
    slug: `six-hour-quote-${randomUUID()}`,
    name: "Six-hour reception",
    price: 10000,
    max_guests: 50,
    duration_minutes: 360,
    addons: JSON.stringify([
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 200000 },
    ]),
  });
  await insertPackageServiceFixture(db, {
    organizer_id: testOrganizerId,
    package_id: pkg.id,
    service_id: serviceId,
    included_minutes: 480,
  });

  const day = (await workflow(bookingId)).days.find(({ id }) => id === friday)!;

  const plan = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: 50,
    setup: null,
    notes: null,
    packageId: pkg.id,
    venueId: null,
    services: [{ serviceId, requestedHours: 7 }],
  };
  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: { ...plan, packageAddons: [{ addonId: "hour", quantity: 1 }] },
  });

  const before = (await workflow(bookingId)).days.find(
    ({ id }) => id === friday,
  )!;

  const failed = await changeDay(
    bookingId,
    {
      kind: "save_day",
      eventDayId: friday,
      day: { ...plan, packageAddons: [] },
    },
    400,
  );
  assert.match(
    failed.error,
    /DJ: Service time exceeds the package limit of 6 hours/,
  );
  assert.deepEqual(
    (await workflow(bookingId)).days.find(({ id }) => id === friday),
    before,
  );

  // A new version can shorten the window by removing a purchased hour.
  const latestPackageVersionId = await revisePackageFixture(db, pkg.id, {
    addons: JSON.stringify([]),
  });
  const repin = await read(
    await call(`${inquiryPath(bookingId)}/use-latest-version`, "POST", {
      kind: "package",
      itemId: pkg.id,
      eventDayId: friday,
      expectedDayUpdatedAt: before.updatedAt,
    }),
    409,
  );
  assert.match(
    repin.error,
    /DJ: Service time exceeds the package limit of 6 hours/,
  );
  assert.deepEqual(
    (await workflow(bookingId)).days.find(({ id }) => id === friday),
    { ...before, latestPackageVersionId },
  );

  await changeDay(bookingId, { kind: "confirm_day", eventDayId: friday });
  const valid = await preparation(bookingId, friday);

  const draftInput = {
    eventDayId: friday,
    expectedScopeRevision: valid.expectedScopeRevision,
    expectedPricingRevision: valid.expectedPricingRevision,
    expectedDayUpdatedAt: valid.expectedDayUpdatedAt,
    currentOffer: valid.currentOffer,
    expectedDraftRevision: null,
    revisionReason: null,
    items: valid.items.map(({ item }) => item),
    reviewed: true,
  };

  const { draft: reviewed } = await read(
    await call(
      `${inquiryPath(bookingId)}/quotations/draft`,
      "POST",
      draftInput,
    ),
    200,
  );

  // Simulate a booking saved before the cap existed. The included service has no priced line.
  await db
    .updateTable("event_days_package")
    .set({ addon_quantities: JSON.stringify([]) })
    .where("event_day_id", "=", friday)
    .execute();
  await changeDay(bookingId, { kind: "confirm_day", eventDayId: friday });
  const basis = await preparation(bookingId, friday);
  assert.ok(
    basis.blockers.some((message) =>
      /DJ: Service time exceeds the package limit of 6 hours/.test(message),
    ),
  );
  assert.equal(
    basis.items.some(({ item }) => item.serviceId === serviceId),
    false,
  );

  const draft = await read(
    await call(`${inquiryPath(bookingId)}/quotations/draft`, "POST", {
      ...draftInput,
      expectedScopeRevision: basis.expectedScopeRevision,
      expectedPricingRevision: basis.expectedPricingRevision,
      expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
      currentOffer: basis.currentOffer,
      expectedDraftRevision: reviewed.revision,
      items: basis.items.map(({ item }) => item),
      reviewed: false,
    }),
    400,
  );

  assert.match(
    draft.error,
    /DJ: Service time exceeds the package limit of 6 hours/,
  );
  const delivery = await read(
    await call(`${inquiryPath(bookingId)}/quotations/send`, "POST", {
      requestId: randomUUID(),
      days: [
        {
          eventDayId: friday,
          expectedDraftRevision: reviewed.revision,
          expectedPendingReviewIds: [],
        },
      ],
      downPayment: null,
      expiryDays: null,
    }),
    409,
  );
  assert.match(
    delivery.error,
    /DJ: Service time exceeds the package limit of 6 hours/,
  );

  await changeDay(bookingId, {
    kind: "save_day",
    eventDayId: friday,
    day: { ...plan, packageAddons: [], services: [{ serviceId }] },
  });
  assert.deepEqual((await preparation(bookingId, friday)).blockers, []);
});
