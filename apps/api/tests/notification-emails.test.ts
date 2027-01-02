import {
  insertVenueFixture,
  insertPackageFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
  insertServiceFixture,
  insertPackageServiceFixture,
  insertDayServiceFixture,
} from "./helpers/catalog-versions.js";
import "dotenv/config";
import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { Pool, type Client } from "pg";
import { edgeJobWorkers } from "../src/constants/edge-job-workers.js";
import { createNotificationData } from "../src/data/notifications/create-notification.js";
import { outdateBookingQuotationData } from "../src/data/quotations/outdate-event-day-quotation.js";
import { runOneBackgroundJob } from "../src/services/background-jobs/run-one-background-job.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";
import { sendSubscriptionRemindersService } from "../src/services/subscriptions/send-subscription-reminders.js";
import { buildNotificationEmail } from "../src/services/notifications/build-notification-email.js";
import { timeRange } from "../src/services/notifications/email-format.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_notification_emails_${randomUUID().replaceAll("-", "")}`;

const realFetch = globalThis.fetch;

type SentEmail = {
  key: string | null;
  authorization: string | null;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
};

let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;
let sent: SentEmail[];
let respond: () => Response;

before(async () => {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  adminPool = new Pool({ connectionString: url.href });
  await adminPool.query(`CREATE DATABASE "${database}"`);
  url.pathname = database;
  pool = new Pool({ connectionString: url.href });
  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );

  setTestConfig({ SUPABASE_DB_URL: url.href });
  ({ db } = await import("../src/db/client.js"));
});

beforeEach(async () => {
  setTestConfig({
    RESEND_API_KEY: "fixture-key",
    RESEND_FROM_EMAIL: "Ignored <notify@example.test>",
    WEB_ORIGIN: "https://app.example.test,https://other.example.test",
  });
  await pool.query("delete from background_jobs");
  sent = [];
  respond = () => Response.json({ id: `resend-${sent.at(-1)!.key}` });
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://api.resend.com/emails");
    const headers = new Headers(init?.headers);
    sent.push({
      ...JSON.parse(String(init?.body)),
      key: headers.get("idempotency-key"),
      authorization: headers.get("authorization"),
    });

    return respond();
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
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

async function user(role: "admin" | "customer" | "super_admin" = "customer") {
  return db
    .insertInto("users")
    .values({
      role,
      email: `${randomUUID()}@example.test`,
      password_hash: "unused",
    })
    .returning(["id", "email"])
    .executeTakeFirstOrThrow();
}

async function fixture() {
  const organizer = await db
    .insertInto("organizers")
    .values({ slug: randomUUID(), name: 'Lumina "Best" Events' })
    .returning("id")
    .executeTakeFirstOrThrow();
  const customer = await user();
  const booking = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      contact_name: "Maria Santos",
      phone_number: "09170000000",
      event_type: "Wedding",
      budget: "₱200,000",
      time_zone: "Asia/Manila",
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const day = await db
    .insertInto("event_days")
    .values({
      booking_request_id: booking.id,
      status: "scheduled",
      event_date: "2027-02-13",
      starts_at: "2027-02-13T06:00:00Z",
      ends_at: "2027-02-13T14:00:00Z",
      guest_count: 120,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { organizerId: organizer.id, customer, id: booking.id, day: day.id };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

const confirmed = (f: Fixture): NotificationContent => ({
  type: "booking_confirmed",
  payload: {
    bookingRequestId: f.id,
    quotationId: randomUUID(),
    dates: ["2027-02-13"],
  },
});

test("notification contract reads historical day and whole-booking confirmations", () => {
  assert.equal(
    notificationContentSchema.safeParse({
      type: "event_day_updated",
      payload: {
        bookingRequestId: randomUUID(),
        eventDayId: randomUUID(),
        change: "confirmed",
        date: "2027-02-13",
        previousDate: null,
      },
    }).success,
    true,
  );
  assert.equal(
    notificationContentSchema.safeParse({
      type: "booking_confirmed",
      payload: {
        bookingRequestId: randomUUID(),
        quotationId: randomUUID(),
        dates: ["2027-02-13", "2027-02-14"],
      },
    }).success,
    true,
  );
});

const notifyCustomer = (f: Fixture) =>
  db
    .transaction()
    .execute((trx) =>
      createNotificationData(
        trx,
        { userId: f.customer.id, organizerId: f.organizerId },
        randomUUID(),
        confirmed(f),
      ),
    );

async function work(workerDb = db) {
  await pool.query(
    "update background_jobs set available_at = now() - interval '1 second' where status = 'pending'",
  );

  return runOneBackgroundJob(workerDb, {
    signal: new AbortController().signal,
    jobTypes: edgeJobWorkers.emails.jobTypes,
  });
}

const email = (f: Fixture) =>
  db
    .selectFrom("notification_emails as e")
    .innerJoin("notifications as n", "n.id", "e.notification_id")
    .selectAll("e")
    .where("n.organizer_id", "=", f.organizerId)
    .executeTakeFirstOrThrow();

const jobs = async () =>
  (await pool.query("select status, attempts from background_jobs")).rows;

async function queueQuotationEmail(
  f: Fixture,
  previous?: { quoteId: string; conversationId: string },
) {
  const organizer = await user("admin");
  const version = previous ? 2 : 1;
  const quote = await db
    .insertInto("booking_quotations")
    .values({
      booking_request_id: f.id,
      created_by: organizer.id,
      expiry_days: 1,
      previous_quotation_id: previous?.quoteId ?? null,
      version,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days_quotations")
    .values({
      booking_quotation_id: quote.id,
      event_day_id: f.day,
      reviewed_at: new Date(),
      day_snapshot: JSON.stringify({
        eventDate: "2027-02-13",
        guestCount: 120,
        startsAt: "2027-02-13T06:00:00.000Z",
        endsAt: "2027-02-13T14:00:00.000Z",
        setup: null,
      }),
    })
    .execute();
  const sentAt = new Date();
  await db
    .updateTable("booking_quotations")
    .set({ status: "sent", sent_at: sentAt })
    .where("id", "=", quote.id)
    .execute();
  const conversationId =
    previous?.conversationId ??
    (
      await db
        .insertInto("conversations")
        .values({
          booking_request_id: f.id,
          customer_id: f.customer.id,
          organizer_id: f.organizerId,
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  await db.transaction().execute((trx) =>
    createNotificationData(
      trx,
      { userId: f.customer.id, organizerId: f.organizerId },
      quote.id,
      {
        type: "quotation_sent",
        payload: {
          bookingRequestId: f.id,
          conversationId,
          quotationId: quote.id,
          version,
        },
      },
    ),
  );

  return { quoteId: quote.id, conversationId, sentAt };
}

for (const state of [
  "valid",
  "outdated",
  "expired",
  "answered",
  "withdrawn",
  "answered while rendering",
] as const) {
  test(`the worker handles a quotation sent email when the quotation is ${state}`, async (t) => {
    const f = await fixture();
    const { quoteId, sentAt } = await queueQuotationEmail(f);
    const pending = await email(f);

    const notification = () =>
      db
        .selectFrom("notifications")
        .selectAll()
        .where("id", "=", pending.notification_id)
        .executeTakeFirstOrThrow();

    const original = await notification();

    if (state === "outdated") {
      await db.transaction().execute((trx) =>
        outdateBookingQuotationData(trx, f.id),
      );
    }

    if (state === "expired") {
      t.mock.timers.enable({
        apis: ["Date"],
        now: sentAt.getTime() + 86_400_000,
      });
    }

    const recordResponse = (response: "accepted" | "declined") =>
      db
        .updateTable("booking_quotations")
        .set({
          customer_response: response,
          responded_at: new Date(),
          responded_by: f.customer.id,
        })
        .where("id", "=", quoteId)
        .execute();

    if (state === "answered") await recordResponse("declined");

    if (state === "withdrawn") {
      await recordResponse("accepted");
      await db
        .updateTable("booking_quotations")
        .set({ withdrawn_at: new Date() })
        .where("id", "=", quoteId)
        .execute();
    }

    let workerDb = db;

    if (state === "answered while rendering") {
      workerDb = db.withPlugin({
        transformQuery: ({ node }) => node,
        async transformResult({ result }) {
          if (
            result.rows.some((row) => row.id === quoteId && row.status === "sent")
          )
            await recordResponse("accepted");

          return result;
        },
      });
    }

    assert.equal(await work(workerDb), true);
    assert.equal(sent.length, state === "valid" ? 1 : 0);
    const delivered = await email(f);

    if (state === "valid") {
      assert.equal(sent[0]!.to, f.customer.email);
      assert.equal(sent[0]!.subject, "Your Wedding quotation is ready");
      assert.ok(delivered.sent_at);
    } else {
      assert.equal(delivered.sent_at, null);
      assert.equal(delivered.resend_email_id, null);
    }

    assert.deepEqual(await notification(), original);
    assert.deepEqual(await jobs(), [{ status: "completed", attempts: 1 }]);
    assert.equal(await work(), false);

    if (state === "answered" || state === "withdrawn") {
      assert.equal(
        await buildNotificationEmail(db, {
          ...original,
          organizer_name: 'Lumina "Best" Events',
        }),
        null,
      );
    }
  });
}

test("the worker skips a quotation outdated while rendering a retry", async () => {
  const f = await fixture();
  const { quoteId } = await queueQuotationEmail(f);
  const pending = await email(f);
  respond = () =>
    Response.json({ name: "rate_limit_exceeded" }, { status: 429 });
  assert.equal(await work(), true);
  assert.deepEqual(await jobs(), [{ status: "pending", attempts: 1 }]);
  assert.equal(sent.length, 1);

  respond = () => Response.json({ id: "unexpected-delivery" });

  const workerDb = db.withPlugin({
    transformQuery: ({ node }) => node,
    async transformResult({ result }) {
      // Change storage after the renderer has read the original header.
      if (
        result.rows.some((row) => row.id === quoteId && row.status === "sent")
      ) {
        await db.transaction().execute((trx) =>
          outdateBookingQuotationData(trx, f.id),
        );
      }

      return result;
    },
  });

  assert.equal(await work(workerDb), true);
  assert.equal(sent.length, 1);
  assert.deepEqual(await email(f), pending);
  assert.deepEqual(await jobs(), [{ status: "completed", attempts: 2 }]);
});

test("the worker sends only the replacement quotation email", async () => {
  const f = await fixture();
  const previous = await queueQuotationEmail(f);
  const pending = await email(f);

  const notification = () =>
    db
      .selectFrom("notifications")
      .selectAll()
      .where("id", "=", pending.notification_id)
      .executeTakeFirstOrThrow();

  const original = await notification();
  await db
    .updateTable("booking_quotations")
    .set({ status: "superseded", superseded_at: new Date() })
    .where("id", "=", previous.quoteId)
    .execute();
  const replacement = await queueQuotationEmail(f, previous);

  assert.equal(await work(), true);
  assert.equal(await work(), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, f.customer.email);
  assert.ok(sent[0]!.text.includes(`quotation=${replacement.quoteId}`));
  assert.deepEqual(await notification(), original);
  assert.deepEqual(
    await db
      .selectFrom("notification_emails")
      .selectAll()
      .where("notification_id", "=", pending.notification_id)
      .executeTakeFirstOrThrow(),
    pending,
  );
  assert.deepEqual(await jobs(), [
    { status: "completed", attempts: 1 },
    { status: "completed", attempts: 1 },
  ]);
  assert.equal(await work(), false);
});

test("every member can be notified, but only managers get an email and a job", async () => {
  const f = await fixture();
  const [admin, owner, staff, platform] = await Promise.all([
    user("admin"),
    user(),
    user(),
    user("super_admin"),
  ]);
  await db
    .insertInto("organizer_memberships")
    .values(
      [
        { ...admin, role: "admin" as const, activated_at: null },
        { ...owner, role: "owner" as const, activated_at: new Date() },
        { ...staff, role: "customer" as const, activated_at: null },
        { ...platform, role: "admin" as const, activated_at: null },
      ].map(({ id, role, activated_at }) => ({
        organizer_id: f.organizerId,
        user_id: id,
        role,
        activated_at,
      })),
    )
    .execute();

  const notify = (source: string) =>
    db.transaction().execute((trx) =>
      createNotificationData(
        trx,
        { role: "member", organizerId: f.organizerId },
        source,
        {
          type: "booking_request_created",
          payload: { bookingRequestId: f.id, organizerId: f.organizerId },
        },
      ),
    );

  const source = randomUUID();
  await notify(source);
  await notify(source);

  const rows = await db
    .selectFrom("notifications as n")
    .leftJoin("notification_emails as e", "e.notification_id", "n.id")
    .select(["n.id", "n.recipient_user_id", "e.recipient_email"])
    .where("n.source_event_id", "=", source)
    .execute();
  assert.equal(rows.length, 4);

  const emailed = rows.filter(({ recipient_email }) => recipient_email);

  assert.deepEqual(
    emailed.map(({ recipient_email }) => recipient_email).sort(),
    [admin.email, owner.email].sort(),
  );
  const queued = await pool.query<{ dedupe_key: string }>(
    "select dedupe_key from background_jobs where organizer_id = $1",
    [f.organizerId],
  );
  assert.deepEqual(
    queued.rows.map(({ dedupe_key }) => dedupe_key).sort(),
    emailed.map(({ id }) => id).sort(),
  );

  // An owner who has not activated the workspace is not emailed yet.
  await db
    .updateTable("organizer_memberships")
    .set({ activated_at: null })
    .where("user_id", "=", owner.id)
    .execute();
  const later = randomUUID();
  await notify(later);
  const laterEmails = await db
    .selectFrom("notifications as n")
    .innerJoin("notification_emails as e", "e.notification_id", "n.id")
    .select("e.recipient_email")
    .where("n.source_event_id", "=", later)
    .execute();
  assert.deepEqual(laterEmails, [{ recipient_email: admin.email }]);
});

test("a rolled-back change leaves no notification, email or job", async () => {
  const f = await fixture();
  await assert.rejects(
    db.transaction().execute(async (trx) => {
      await createNotificationData(
        trx,
        { userId: f.customer.id, organizerId: f.organizerId },
        randomUUID(),
        confirmed(f),
      );
      throw new Error("rollback");
    }),
    /rollback/,
  );
  await assert.rejects(email(f));
  assert.deepEqual(await jobs(), []);
});

test("a busy queue does not block or roll back a notification", async () => {
  const f = await fixture();
  const worker = await pool.connect();

  try {
    // Heartbeats hold this lock, then wait for a job row the caller may own.
    await worker.query("begin");
    await worker.query("select pg_advisory_xact_lock(1129073994, 1)");
    await notifyCustomer(f);
    assert.deepEqual(await jobs(), [{ status: "pending", attempts: 0 }]);
  } finally {
    await worker.query("rollback");
    worker.release();
  }
});

test("a manager who lost access before sending is not emailed", async () => {
  const f = await fixture();
  const manager = await user("admin");
  await db
    .insertInto("organizer_memberships")
    .values({ organizer_id: f.organizerId, user_id: manager.id, role: "admin" })
    .execute();

  const notify = () =>
    db.transaction().execute((trx) =>
      createNotificationData(
        trx,
        { role: "admin", organizerId: f.organizerId },
        randomUUID(),
        {
          type: "booking_cancelled_by_customer",
          payload: { bookingRequestId: f.id, organizerId: f.organizerId },
        },
      ),
    );

  await notify();
  await work();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, manager.email);
  assert.deepEqual(Object.keys(sent[0]!).sort(), [
    "authorization",
    "from",
    "html",
    "key",
    "subject",
    "text",
    "to",
  ]);

  await notify();
  await db
    .deleteFrom("organizer_memberships")
    .where("user_id", "=", manager.id)
    .execute();
  await work();
  assert.equal(sent.length, 1);
  assert.ok((await jobs()).every(({ status }) => status === "completed"));
});

test("the worker sends once through Resend and saves the receipt", async () => {
  const f = await fixture();
  await notifyCustomer(f);
  assert.equal(await work(), true);
  const saved = await email(f);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.key, saved.notification_id);
  assert.equal(sent[0]!.authorization, "Bearer fixture-key");
  assert.equal(
    sent[0]!.from,
    '"Lumina  Best  Events via SALIKHA" <notify@example.test>',
  );
  assert.equal(sent[0]!.to, f.customer.email);
  assert.equal(sent[0]!.subject, "Confirmed: your Wedding booking");
  assert.match(sent[0]!.text, /Hi Maria,/);
  assert.match(sent[0]!.text, /February 13, 2027/);
  assert.match(
    sent[0]!.text,
    new RegExp(
      `https://app\\.example\\.test/app/events\\?bookingRequest=${f.id}`,
    ),
  );
  assert.equal(saved.resend_email_id, `resend-${saved.notification_id}`);
  assert.ok(saved.sent_at);
  assert.deepEqual(await jobs(), [{ status: "completed", attempts: 1 }]);

  // A replayed job finds the saved receipt.
  await pool.query(
    "update background_jobs set status = 'pending', attempts = 0, completed_at = null",
  );
  await work();
  assert.equal(sent.length, 1);
  assert.equal(await work(), false);
});

test("a failed send retries with the same key, then stops as failed", async () => {
  const f = await fixture();
  await notifyCustomer(f);
  respond = () =>
    Response.json({ name: "rate_limit_exceeded" }, { status: 429 });
  await work();
  assert.deepEqual(await jobs(), [{ status: "pending", attempts: 1 }]);
  assert.equal((await email(f)).sent_at, null);

  respond = () => Response.json({ id: "resend-retry" });
  await work();
  assert.equal(new Set(sent.map(({ key }) => key)).size, 1);
  assert.equal((await email(f)).resend_email_id, "resend-retry");

  const other = await fixture();
  await notifyCustomer(other);
  await pool.query("delete from background_jobs where status = 'completed'");
  respond = () => new Response("unavailable", { status: 503 });

  for (let attempt = 0; attempt < 4; attempt++) await work();

  assert.deepEqual(await jobs(), [{ status: "failed", attempts: 4 }]);
  assert.equal((await email(other)).sent_at, null);
});

test("only a reused key counts as already sent; a parallel request retries", async () => {
  const f = await fixture();
  await notifyCustomer(f);
  respond = () =>
    Response.json({ name: "concurrent_idempotent_requests" }, { status: 409 });
  await work();
  assert.equal((await email(f)).sent_at, null);

  respond = () =>
    Response.json({ name: "invalid_idempotent_request" }, { status: 409 });
  await work();
  const saved = await email(f);
  assert.ok(saved.sent_at);
  assert.equal(saved.resend_email_id, null);
  assert.deepEqual(await jobs(), [{ status: "completed", attempts: 2 }]);
});

test("nothing is requested while an email setting is missing", async () => {
  for (const name of [
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "WEB_ORIGIN",
  ] as const) {
    const f = await fixture();
    await notifyCustomer(f);
    setTestConfig({
      RESEND_API_KEY: "fixture-key",
      RESEND_FROM_EMAIL: "notify@example.test",
      WEB_ORIGIN: "https://app.example.test",
      [name]: "",
    });
    await work();
    assert.equal((await email(f)).sent_at, null);
    await pool.query("delete from background_jobs");
  }

  assert.equal(sent.length, 0);
});

test("each notification rebuilds its approved email with the right sender and link", async () => {
  const f = await fixture();
  const venue = await insertVenueFixture(db, {
    name: "Package Pavilion",
    slug: randomUUID(),
    organizer_id: f.organizerId,
  });
  const pkg = await insertPackageFixture(db, {
    name: "Venue package",
    slug: randomUUID(),
    organizer_id: f.organizerId,
    venue_id: venue.id,
    price: 20000,
    max_guests: 120,
  });
  await insertDayPackageFixture(db, {
    event_day_id: f.day,
    package_id: pkg.id,
    added_by: "customer",
  });
  await insertDayVenueFixture(db, {
    event_day_id: f.day,
    venue_id: venue.id,
    added_by: "customer",
  });
  await db
    .updateTable("event_days")
    .set({ venue_kind: "included" })
    .where("id", "=", f.day)
    .execute();
  const service = await insertServiceFixture(db, {
    organizer_id: f.organizerId,
    name: "Email package booth",
    slug: randomUUID(),
    description: "Photo booth",
    pricing_mode: "base_excess",
    base_price_minor: 400000n,
    included_pax: 30,
    extra_pax_rate_minor: 5000n,
  });
  await insertPackageServiceFixture(db, {
    organizer_id: f.organizerId,
    package_id: pkg.id,
    service_id: service.id,
    included_pax: 50,
    allow_extra_guests: true,
  });
  await insertDayServiceFixture(db, {
    event_day_id: f.day,
    service_id: service.id,
    requested_pax: 55,
    added_by: "customer",
  });
  const history = await db
    .insertInto("booking_request_status_history")
    .values({
      booking_request_id: f.id,
      status: "cancelled",
      changed_by: f.customer.id,
      reason: "Changed <plans>",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const booking = { bookingRequestId: f.id };
  const owned = { ...booking, organizerId: f.organizerId };
  const conversationId = randomUUID();
  const workspace = `https://app.example.test/app/organizers/${f.organizerId}`;
  const customerLink = `https://app.example.test/app/events?bookingRequest=${f.id}`;
  const day = { eventDayId: f.day, date: "2027-02-13", previousDate: null };
  const change = {
    kind: "reschedule" as const,
    date: "2027-02-13",
    proposedDate: "2027-02-20",
  };
  const meeting = {
    ...booking,
    kind: "call" as const,
    date: "2027-01-08",
    time: "15:00",
    timeZone: "Asia/Manila",
    location: "https://meet.example.test/abc",
    previous: null,
  };

  const cases: [NotificationContent, string, string, RegExp?][] = [
    [
      { type: "booking_request_created", payload: booking },
      "New Wedding request from Maria Santos",
      `${workspace}/messages?inquiry=${f.id}`,
      /120[\s\S]*₱200,000/,
    ],
    ...(
      [
        ["needs_details", "needs more details for your Wedding"],
        ["accepted", "accepted your Wedding request"],
        ["declined", "Update on your Wedding request"],
        ["cancelled", "Your Wedding booking was cancelled"],
      ] as const
    ).map(
      ([status, subject]): [NotificationContent, string, string, RegExp] => [
        {
          type: "booking_status_updated",
          payload: { ...booking, status },
        },
        subject,
        customerLink,
        status === "accepted" ? /not confirmed yet/ : /Changed <plans>/,
      ],
    ),
    [
      {
        type: "event_day_updated",
        payload: {
          ...booking,
          ...day,
          change: "moved",
          previousDate: "2027-02-06",
        },
      },
      "New date for your Wedding: February 13, 2027",
      customerLink,
      /Saturday, February 13, 2027[\s\S]*Package Pavilion[\s\S]*Saturday, February 6, 2027/,
    ],
    [
      {
        type: "event_day_updated",
        payload: { ...booking, ...day, change: "postponed" },
      },
      "Your Wedding on February 13, 2027 was postponed",
      customerLink,
    ],
    [
      {
        type: "event_day_updated",
        payload: { ...booking, ...day, change: "cancelled" },
      },
      "Your Wedding day on February 13, 2027 was cancelled",
      customerLink,
    ],
    [
      {
        type: "day_change_declined",
        payload: { ...booking, ...change, reason: "Unavailable" },
      },
      "Your date change request was declined",
      customerLink,
      /Saturday, February 20, 2027[\s\S]*Unavailable/,
    ],
    [
      { type: "day_change_requested", payload: { ...owned, ...change } },
      "Maria Santos asked to move their event day",
      `${workspace}/change-requests`,
      /Saturday, February 20, 2027/,
    ],
    [
      { type: "booking_cancelled_by_customer", payload: owned },
      "Maria Santos cancelled their Wedding booking",
      `${workspace}/messages?inquiry=${f.id}`,
      /Changed <plans>/,
    ],
    [
      {
        type: "consultation_updated",
        payload: { ...meeting, change: "scheduled" },
      },
      "January 8, 3:00 PM",
      customerLink,
      /https:\/\/meet\.example\.test\/abc/,
    ],
    [
      {
        type: "consultation_updated",
        payload: {
          ...meeting,
          change: "rescheduled",
          previous: { date: "2027-01-07", time: "00:30" },
        },
      },
      "New consultation time: January 8, 3:00 PM",
      customerLink,
      /Thursday, January 7, 12:30 AM/,
    ],
    [
      {
        type: "consultation_updated",
        payload: { ...meeting, change: "cancelled" },
      },
      "Your January 8 consultation was cancelled",
      customerLink,
    ],
  ];

  for (const [content, subject, link, text] of cases) {
    const built = await buildNotificationEmail(db, {
      ...content,
      source_event_id: history.id,
      organizer_id: f.organizerId,
      organizer_name: "Lumina Events",
    });
    const label = JSON.stringify(content);
    assert.ok(built, label);
    assert.ok(built.subject.includes(subject), `${label}: ${built.subject}`);
    assert.ok(built.text.includes(link), `${label}: ${built.text}`);
    assert.equal(
      built.senderName,
      link.startsWith(workspace) ? "SALIKHA" : "Lumina Events via SALIKHA",
      label,
    );
    assert.doesNotMatch(built.html, /<plans>|undefined|null/);

    if (text) assert.match(built.text, text, label);
  }

  // The day change email asks a blocked organizer to renew.
  const responds: NotificationContent[] = [
    ...cases
      .map(([content]) => content)
      .filter(({ type }) => type === "day_change_requested"),
  ];

  assert.equal(responds.length, 1);

  const asksToRenew = async (content: NotificationContent) => {
    const built = await buildNotificationEmail(db, {
      ...content,
      source_event_id: history.id,
      organizer_id: f.organizerId,
      organizer_name: "Lumina Events",
    });

    assert.ok(built);

    return built.text.includes("Renew to respond");
  };

  for (const content of responds)
    assert.equal(await asksToRenew(content), true, content.type);

  await db
    .insertInto("organizer_subscriptions")
    .values({
      organizer_id: f.organizerId,
      expires_at: new Date("2099-01-01T00:00:00Z"),
    })
    .execute();

  for (const content of responds)
    assert.equal(await asksToRenew(content), false, content.type);
});

test("an event that ends after midnight names the end date", () => {
  assert.equal(
    timeRange("2027-02-13T10:00:00Z", "2027-02-13T17:00:00Z", "Asia/Manila"),
    "6:00 PM to February 14, 1:00 AM",
  );
});

test("email records are closed to browser database roles", async () => {
  const { rows } = await pool.query<{ relrowsecurity: boolean }>(
    "select relrowsecurity from pg_class where oid = 'public.notification_emails'::regclass",
  );
  assert.equal(rows[0]?.relrowsecurity, true);

  for (const role of ["anon", "authenticated"]) {
    const grants = await pool.query<{ granted: boolean }>(
      `select has_table_privilege($1, 'public.notification_emails',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as granted`,
      [role],
    );
    assert.equal(grants.rows[0]?.granted, false, role);
  }
});

const dayMs = 24 * 60 * 60 * 1000;

const fromNow = (ms: number) => new Date(Date.now() + ms);

async function subscribed(expiresAt: Date) {
  const { id } = await db
    .insertInto("organizers")
    .values({ slug: randomUUID(), name: "Lumina Events" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const admin = await user("admin");
  const owner = await user();
  const inquiryOnly = await user();
  await user();
  await db
    .insertInto("organizer_memberships")
    .values([
      { organizer_id: id, user_id: admin.id, role: "admin" },
      {
        organizer_id: id,
        user_id: owner.id,
        role: "owner",
        activated_at: new Date(),
      },
      { organizer_id: id, user_id: inquiryOnly.id, role: "customer" },
    ])
    .execute();
  await activateOrganizerSubscription(pool, id, { expiresAt });

  return { id, managers: [admin, owner] };
}

const reminded = async (organizerId: string) =>
  (
    await pool.query<{ recipient_user_id: string; kind: string }>(
      `select recipient_user_id, payload->>'kind' as kind from notifications
       where organizer_id = $1 and type = 'subscription_reminder'`,
      [organizerId],
    )
  ).rows;

async function drain() {
  while (await work());
}

test("each reminder reaches owners and admins once at its moment", async () => {
  const expiresAt = fromNow(30 * dayMs);
  const { id, managers } = await subscribed(expiresAt);

  const sweep = (offset: number) =>
    sendSubscriptionRemindersService(
      db,
      new Date(expiresAt.getTime() + offset),
    );

  await sweep(-7 * dayMs - 1000);
  assert.equal((await reminded(id)).length, 0);

  const moments = [
    [-7 * dayMs, "week"],
    [-dayMs, "day"],
    [0, "expired"],
    [6 * dayMs, "grace_ending"],
  ] as const;

  for (const [index, [offset, kind]] of moments.entries()) {
    await sweep(offset);
    await sweep(offset + 1000);
    const rows = await reminded(id);
    assert.equal(rows.length, (index + 1) * 2, kind);
    assert.deepEqual(
      rows
        .filter((row) => row.kind === kind)
        .map((row) => row.recipient_user_id)
        .sort(),
      managers.map((manager) => manager.id).sort(),
    );
  }

  await sweep(7 * dayMs);
  assert.equal((await reminded(id)).length, 8);
});

test("reminder emails are dropped after renewal or once their moment passed", async () => {
  const { id, managers } = await subscribed(fromNow(5 * dayMs));
  await sendSubscriptionRemindersService(db);
  assert.equal((await reminded(id)).length, 2);

  await activateOrganizerSubscription(pool, id, {
    expiresAt: fromNow(35 * dayMs),
  });
  await drain();
  await sendSubscriptionRemindersService(db);
  assert.equal(sent.length, 0);
  assert.equal((await reminded(id)).length, 2);

  const passed = fromNow(-8 * dayMs);
  await activateOrganizerSubscription(pool, id, { expiresAt: passed });
  await sendSubscriptionRemindersService(
    db,
    new Date(passed.getTime() - 7 * dayMs),
  );
  await drain();
  assert.equal(sent.length, 0);

  await activateOrganizerSubscription(pool, id, {
    expiresAt: fromNow(dayMs / 2),
  });
  await sendSubscriptionRemindersService(db);
  await drain();
  assert.deepEqual(
    sent.map((message) => message.to).sort(),
    managers.map((manager) => manager.email).sort(),
  );
  assert.equal(sent[0]!.subject, "Your subscription ends within 24 hours");
  assert.ok(
    sent[0]!.text.includes(
      `https://app.example.test/app/organizers/${id}/billing`,
    ),
  );
});

test("an idle queue still triggers the signed reminder schedule", async () => {
  await pool.query(`
    create schema net;
    create table net.http_request_queue (method text, url text);
    create table net.calls (url text, headers jsonb);
    create function net.http_post(url text, headers jsonb, timeout_milliseconds integer)
      returns void language sql as 'insert into net.calls values ($1, $2)';
    create schema vault;
    create table vault.decrypted_secrets (name text, decrypted_secret text);
    create schema if not exists extensions;
    create extension if not exists pgcrypto with schema extensions`);
  const { emails, reminders } = edgeJobWorkers;

  for (const { secret } of [emails, reminders])
    await pool.query("insert into vault.decrypted_secrets values ($1, $2)", [
      secret,
      randomUUID(),
    ]);

  const { scheduleEdgeWorkers } =
    await import("../scripts/schedule-edge-workers.js");
  const { runEdgeJobRequest } = await import("../src/edge/run-edge-job.js");
  const { app } = await import("../src/edge/server.js");
  const schedules = new Map<unknown, unknown[]>();
  await scheduleEdgeWorkers(
    {
      async query(text: string, params?: unknown[]) {
        if (text.includes("cron.schedule")) schedules.set(params![0], params!);
      },
    } as unknown as Client,
    new URL("https://api.example.test/functions/v1/api"),
  );

  // Run the stored cron command the way pg_cron would.
  const tick = async (scheduleName: string) => {
    const [, , command, url] = schedules.get(scheduleName)!;
    const { rows } = await pool.query(
      "select format($1::text, $2::text) as command",
      [command, url],
    );
    await pool.query("delete from net.calls");
    await pool.query(rows[0].command);

    return (await pool.query("select url, headers from net.calls")).rows;
  };

  const send = async (
    call: { url: string; headers: Record<string, string> },
    worker: typeof emails | typeof reminders,
  ) => {
    const response = await runEdgeJobRequest(
      new Request(call.url, { method: "POST", headers: call.headers }),
      worker,
    );

    return { status: response.status, body: await response.json() };
  };

  const { id, managers } = await subscribed(fromNow(dayMs / 2));
  assert.deepEqual(await tick(emails.scheduleName), []);
  const [sweep] = await tick(reminders.scheduleName);
  assert.ok(sweep.url.endsWith(reminders.path));

  const unsigned = await app.request(reminders.path, { method: "POST" });
  assert.equal(unsigned.status, 401);
  assert.deepEqual(await unsigned.json(), { error: "Invalid worker token" });
  assert.equal((await reminded(id)).length, 0);

  assert.deepEqual((await send(sweep, reminders)).body, { swept: true });
  assert.equal((await reminded(id)).length, managers.length);
  assert.equal(sent.length, 0);

  const [email] = await tick(emails.scheduleName);
  assert.equal((await send(email, reminders)).status, 401);
  assert.deepEqual((await send(email, emails)).body, { claimed: true });
  assert.equal(sent.length, 1);
});

async function withNotificationTrigger(body: string, run: () => Promise<void>) {
  await pool.query(`
    create function reminder_test() returns trigger language plpgsql
      as $$ begin ${body}; return new; end $$;
    create trigger reminder_test after insert on notifications
      for each row execute function reminder_test()`);

  try {
    await run();
  } finally {
    await pool.query("drop function reminder_test cascade");
  }
}

test("one failing organizer does not stop the others", async (t) => {
  const failing = await subscribed(fromNow(dayMs / 2));
  const healthy = await subscribed(fromNow(dayMs / 2));

  const errors = t.mock.method(console, "error", () => {});

  await withNotificationTrigger(
    `if new.organizer_id = '${failing.id}' then raise 'private detail'; end if`,
    () => sendSubscriptionRemindersService(db),
  );

  assert.equal((await reminded(healthy.id)).length, 2);
  assert.equal((await reminded(failing.id)).length, 0);
  assert.deepEqual(
    errors.mock.calls.map((call) => call.arguments),
    [["subscription-reminder", { organizerId: failing.id }]],
  );

  await sendSubscriptionRemindersService(db);
  assert.equal((await reminded(failing.id)).length, 2);
});

test("two concurrent sweeps create one notification per manager", async () => {
  const { id, managers } = await subscribed(fromNow(dayMs / 2));

  // The open first insert keeps the reminder looking unsent to the second sweep.
  await withNotificationTrigger("perform pg_sleep(0.3)", async () => {
    await Promise.all([
      sendSubscriptionRemindersService(db),
      sendSubscriptionRemindersService(db),
    ]);
  });

  assert.equal((await reminded(id)).length, managers.length);
  const { rows } = await pool.query(
    "select 1 from background_jobs where organizer_id = $1",
    [id],
  );
  assert.equal(rows.length, managers.length);
});

test("venue and service change emails link to bookings without private venue details", async () => {
  const f = await fixture();
  await db
    .updateTable("event_days")
    .set({
      venue_kind: "customer_provided",
      customer_venue_name: "Private hotel",
      customer_venue_address: "Private address sentinel",
      customer_venue_instructions: "Private instructions sentinel",
    })
    .where("id", "=", f.day)
    .execute();
  const booking = { bookingRequestId: f.id };
  const date = "2027-02-13";

  for (const [kind, label, action] of [
    ["venue_change", "venue", "change the venue for"],
    ["service_change", "service", "change the services for"],
  ] as const) {
    const cases: [NotificationContent, string, string][] = [
      [
        {
          type: "day_change_requested",
          payload: {
            ...booking,
            organizerId: f.organizerId,
            kind,
            date,
            proposedDate: null,
          },
        },
        `asked to ${action}`,
        `/app/organizers/${f.organizerId}/change-requests`,
      ],
      [
        {
          type: "day_change_declined",
          payload: {
            ...booking,
            kind,
            date,
            proposedDate: null,
            reason: "Unavailable",
          },
        },
        `Your ${label} change request was declined`,
        `/app/events?bookingRequest=${f.id}`,
      ],
      [
        {
          type: "event_day_updated",
          payload: {
            ...booking,
            eventDayId: f.day,
            date,
            previousDate: null,
            change: kind,
          },
        },
        `Your ${label} change request was approved`,
        `/app/events?bookingRequest=${f.id}`,
      ],
    ];

    for (const [content, subject, link] of cases) {
      const built = await buildNotificationEmail(db, {
        ...content,
        source_event_id: randomUUID(),
        organizer_id: f.organizerId,
        organizer_name: "Lumina Events",
      });
      assert.ok(built);
      assert.match(built.subject, new RegExp(subject));
      assert.ok(built.text.includes(`https://app.example.test${link}`));
      assert.doesNotMatch(
        built.text,
        /Private address sentinel|Private instructions sentinel/,
      );
      assert.doesNotMatch(
        built.html,
        /Private address sentinel|Private instructions sentinel/,
      );

      if (content.type === "day_change_declined")
        assert.match(built.text, /Unavailable/);
    }
  }
});
