import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import {
  notificationPageSchema,
  type Notification,
} from "@event-management/contracts/notifications";
import { sql } from "kysely";
import { Pool } from "pg";
import { matchRouteFamily } from "../src/edge/match-route.js";
import { startToolCallData } from "../src/data/ai/start-tool-call.js";
import { requestHumanHandoffData } from "../src/data/messages/request-human-handoff.js";
import { createNotificationData } from "../src/data/notifications/create-notification.js";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
} from "./helpers/test-organizer.js";

const database = `em_notification_test_${randomUUID().replaceAll("-", "")}`;

type Account = { id: string; cookie: string };

let db: typeof import("../src/db/client.js").db;
let app: typeof import("../src/app.js").app;
let edge: typeof import("../src/edge/server.js").app;
let adminPool: Pool;
let pool: Pool;

before(async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  adminPool = new Pool({ ...connection, database: process.env.DB_NAME });
  await adminPool.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database });

  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );

  await provisionTestOrganizer(pool);
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ app: edge } = await import("../src/edge/server.js"));
  ({ db } = await import("../src/db/client.js"));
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

async function account(role: "admin" | "customer"): Promise<Account> {
  const token = randomUUID();
  const { id } = await db
    .insertInto("users")
    .values({
      email: `${randomUUID()}@example.test`,
      password_hash: "unused",
      role,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: id,
      token_hash: hashSessionToken(token),
      expires_at: new Date(Date.now() + 3_600_000),
    })
    .execute();

  if (role === "admin")
    await db
      .insertInto("organizer_memberships")
      .values({
        user_id: id,
        organizer_id: testOrganizerId,
        role,
      })
      .execute();

  return { id, cookie: `em_session=${token}` };
}

function call(
  path: string,
  viewer?: Account,
  method = "GET",
  body?: unknown,
  runtime = app,
) {
  return runtime.request(`/v1${path}`, {
    method,
    headers: {
      ...(viewer ? { Cookie: viewer.cookie } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function expectStatus(response: Response, status: number) {
  assert.equal(response.status, status, await response.clone().text());

  return response;
}

async function notifications(viewer: Account, cursor?: string, runtime = app) {
  const query = new URLSearchParams({
    includeBookingDetails: "1",
    includeQuotationDetails: "1",
  });

  if (cursor) query.set("cursor", cursor);

  const response = await expectStatus(
    await call(`/notifications?${query}`, viewer, "GET", undefined, runtime),
    200,
  );
  assert.equal(response.headers.get("cache-control"), "no-store");

  return notificationPageSchema.parse(await response.json());
}

async function organizerNotifications(viewer: Account) {
  const response = await expectStatus(
    await call(`/notifications?organizerId=${testOrganizerId}`, viewer),
    200,
  );

  return notificationPageSchema.parse(await response.json()).notifications;
}

const bookingInput = {
  eventType: "Wedding",
  requestedDays: [{ date: "2099-06-01" }],
  timeZone: "Asia/Manila",
  contactName: "Private Contact",
  phoneNumber: "123456789",
  specialRequests: "Private event details",
};

// Every requested day needs a package, venue, or service.
async function openVenue() {
  const { id } = await db
    .insertInto("venues")
    .values({
      organizer_id: testOrganizerId,
      name: "Notification venue",
      slug: randomUUID(),
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
}

async function createBooking(customer: Account, packageId?: string) {
  const venueId = packageId ? undefined : await openVenue();

  const result = await expectStatus(
    await call("/booking-requests", customer, "POST", {
      ...bookingInput,
      submissionKey: randomUUID(),
      requestedDays: bookingInput.requestedDays.map((day) => ({
        ...day,
        packageId,
        venueId,
      })),
    }),
    201,
  );

  const { bookingRequest } = (await result.json()) as {
    bookingRequest: { id: string };
  };

  return bookingRequest;
}

test("booking creation fans out private notifications and status changes notify only the owner", async () => {
  const first = await account("admin");
  const second = await account("admin");
  const customer = await account("customer");
  const unrelated = await account("customer");
  const booking = await createBooking(customer);

  const firstPage = await notifications(first);
  const secondPage = await notifications(second);
  assert.equal(firstPage.unreadCount, 1);
  assert.equal(secondPage.unreadCount, 1);
  const firstNotice = firstPage.notifications[0];
  const secondNotice = secondPage.notifications[0];
  assert.equal(firstNotice.type, "booking_request_created");
  assert.equal(secondNotice.type, "booking_request_created");
  assert.deepEqual(firstNotice.booking, {
    eventType: bookingInput.eventType,
    preferredDate: bookingInput.requestedDays[0].date,
  });
  assert.deepEqual(secondNotice.booking, firstNotice.booking);
  const legacyResponse = await expectStatus(
    await call("/notifications", first),
    200,
  );
  const legacyPage = notificationPageSchema.parse(await legacyResponse.json());
  assert.equal("booking" in legacyPage.notifications[0], false);
  assert.deepEqual(firstNotice.payload, {
    bookingRequestId: booking.id,
  });
  assert.deepEqual(secondNotice.payload, firstNotice.payload);
  assert.notEqual(firstNotice.id, secondNotice.id);
  assert.deepEqual(await notifications(customer), {
    notifications: [],
    unreadCount: 0,
    nextCursor: null,
  });
  await expectStatus(await call("/notifications"), 401);
  await expectStatus(
    await call(`/notifications/${firstNotice.id}/read`, undefined, "POST", {}),
    401,
  );
  await expectStatus(
    await call(`/notifications/${firstNotice.id}/read`, second, "POST", {}),
    404,
  );
  await expectStatus(
    await call(`/notifications/${randomUUID()}/read`, first, "POST", {}),
    404,
  );
  await expectStatus(
    await call(`/notifications/${firstNotice.id}/read`, first, "POST", {}),
    204,
  );
  const readPage = await notifications(first);
  assert.ok(readPage.notifications[0].readAt);
  assert.equal(readPage.unreadCount, 0);
  await expectStatus(
    await call(`/notifications/${firstNotice.id}/read`, first, "POST", {}),
    204,
  );
  assert.deepEqual(await notifications(first), readPage);
  assert.deepEqual(await notifications(second), secondPage);

  const statusPath = `/admin/booking-requests/${booking.id}/status`;
  const patch = {
    status: "needs_details" as const,
    reason: "Private admin reason",
  };
  await expectStatus(await call(statusPath, unrelated, "PATCH", patch), 403);
  await expectStatus(await call(statusPath, first, "PATCH", patch), 200);
  await expectStatus(await call(statusPath, first, "PATCH", patch), 409);

  const customerPage = await notifications(customer);
  assert.equal(customerPage.unreadCount, 1);
  const statusNotice = customerPage.notifications[0];
  assert.equal(statusNotice.type, "booking_status_updated");
  assert.deepEqual(statusNotice.booking, firstNotice.booking);
  assert.deepEqual(statusNotice.payload, {
    ...firstNotice.payload,
    status: patch.status,
  });
  assert.deepEqual(await notifications(first), readPage);
  assert.deepEqual(await notifications(second), secondPage);
  assert.equal((await notifications(unrelated)).unreadCount, 0);

  const history = await db
    .selectFrom("booking_request_status_history")
    .select("id")
    .where("booking_request_id", "=", booking.id)
    .where("status", "=", patch.status)
    .executeTakeFirstOrThrow();
  const source = await db
    .selectFrom("notifications")
    .select("source_event_id")
    .where("id", "=", customerPage.notifications[0].id)
    .executeTakeFirstOrThrow();
  assert.equal(source.source_event_id, history.id);

  await expectStatus(
    await call(`/booking-requests/${booking.id}/cancel`, customer, "PATCH", {
      reason: "Customer changed plans",
    }),
    200,
  );

  const withNoActiveDate = (notice: Notification) => ({
    ...notice,
    booking: { eventType: bookingInput.eventType, preferredDate: null },
  });

  assert.deepEqual(await notifications(customer), {
    ...customerPage,
    notifications: customerPage.notifications.map(withNoActiveDate),
  });
  await expectStatus(
    await call(`/booking-requests/${booking.id}/cancel`, customer, "PATCH", {
      reason: "Again",
    }),
    409,
  );
  const [cancelled, ...earlier] = (await notifications(second)).notifications;
  assert.equal(cancelled?.type, "booking_cancelled_by_customer");
  assert.deepEqual(cancelled.payload, {
    bookingRequestId: booking.id,
    organizerId: testOrganizerId,
  });
  assert.deepEqual(earlier, secondPage.notifications.map(withNoActiveDate));
  assert.deepEqual(
    (await organizerNotifications(second)).map(({ type }) => type),
    ["booking_cancelled_by_customer"],
  );

  // Losing organizer access hides organizer notifications.
  await db
    .deleteFrom("organizer_memberships")
    .where("user_id", "=", second.id)
    .execute();
  assert.deepEqual(await organizerNotifications(second), []);
});

test("older booking notifications without an accessible booking still load", async () => {
  const admin = await account("admin");
  const owner = await account("customer");
  const viewer = await account("customer");
  const booking = await createBooking(owner);
  const references = [
    { bookingRequestId: booking.id },
    { bookingRequestId: randomUUID() },
  ];

  await db.transaction().execute(async (trx) => {
    for (const reference of references)
      await createNotificationData(trx, { userId: viewer.id }, randomUUID(), {
        type: "booking_status_updated",
        payload: { ...reference, status: "needs_details" },
      });
  });

  const page = await notifications(viewer, undefined, edge);
  assert.equal(page.unreadCount, references.length);

  for (const item of page.notifications) {
    assert.equal(item.type, "booking_status_updated");
    assert.equal(item.booking, undefined);
  }

  const persisted = await db
    .selectFrom("notifications")
    .select("payload")
    .where("recipient_user_id", "=", admin.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(persisted.payload, references[0]);
});

test("stored per-day confirmations remain readable in the notification list", async () => {
  const viewer = await account("customer");
  const payload = {
    bookingRequestId: randomUUID(),
    eventDayId: randomUUID(),
    change: "confirmed" as const,
    date: "2027-02-13",
    previousDate: null,
  };

  await db.transaction().execute((trx) =>
    createNotificationData(trx, { userId: viewer.id }, randomUUID(), {
      type: "event_day_updated",
      payload,
    }),
  );

  for (const application of [app, edge]) {
    const result = await notifications(viewer, undefined, application);

    assert.equal(result.notifications.length, 1);
    assert.equal(result.notifications[0]?.type, "event_day_updated");
    assert.deepEqual(result.notifications[0]?.payload, payload);
  }
});

test("Node and Edge paginate an account's own notifications and keep exact ordering for timestamp ties", async () => {
  const customer = await account("customer");
  const other = await account("customer");

  const sourceIds = Array.from({ length: 24 }, () => randomUUID());

  await db
    .insertInto("notifications")
    .values(
      sourceIds.map((id, index) => ({
        id,
        recipient_user_id: customer.id,
        type: "human_review_requested",
        source_event_id: id,
        payload: { conversationId: id },
        created_at:
          index < 22
            ? "2026-11-21T01:00:00.123456Z"
            : "2026-11-21T01:00:00.123455Z",
      })),
    )
    .execute();
  const first = await notifications(customer);
  assert.equal(first.notifications.length, 20);
  assert.equal(first.unreadCount, 24);
  assert.ok(first.nextCursor);
  assert.deepEqual(first, await notifications(customer, undefined, edge));
  const second = await notifications(customer, first.nextCursor, edge);
  assert.equal(second.unreadCount, 24);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    [...first.notifications, ...second.notifications].map((row) => row.id),
    [
      ...sourceIds.slice(0, 22).sort().reverse(),
      ...sourceIds.slice(22).sort().reverse(),
    ],
  );
  await expectStatus(
    await call(`/notifications?cursor=${first.nextCursor}`, other),
    400,
  );
  await expectStatus(
    await call("/notifications?cursor=invalid", customer),
    400,
  );
  await expectStatus(
    await call(
      `/notifications/${first.notifications[0].id}/read`,
      customer,
      "POST",
      {},
      edge,
    ),
    204,
  );
  assert.equal((await notifications(customer)).unreadCount, 23);
  assert.equal(matchRouteFamily("/v1/notifications"), "notifications");
  assert.equal(matchRouteFamily("/v1/notifications-fake"), null);

  for (const runtime of [app, edge]) {
    const response = await runtime.request("/openapi.json");
    assert.equal(response.status, 200);
    const { paths } = (await response.json()) as {
      paths: Record<string, unknown>;
    };
    assert.ok(paths["/v1/notifications"]);
    assert.ok(paths["/v1/notifications/{id}/read"]);
  }
});

test("booking quotation notifications correlate historical versions and exclude foreign or mismatched records", async () => {
  const admin = await account("admin");
  const customer = await account("customer");
  const foreign = await account("customer");
  const bookingId = randomUUID();
  const conversationId = randomUUID();
  const dayIds = [randomUUID(), randomUUID()];
  const dates = ["2099-06-01", "2099-06-02"];
  const quoteIds = [randomUUID(), randomUUID()];
  const sectionIds = [randomUUID(), randomUUID()];
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: `history-${randomUUID()}`,
      name: "Original package",
      max_guests: 100,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await pool.query(
    `insert into booking_requests (id, organizer_id, customer_id, submission_key, event_type, time_zone, contact_name, phone_number, submitted_at)
     values ($1, $2, $3, $4, 'Wedding', 'Asia/Manila', 'Customer', '09123456789', now())`,
    [bookingId, testOrganizerId, customer.id, randomUUID()],
  );
  await pool.query(
    "insert into conversations (id, organizer_id, customer_id, booking_request_id) values ($1, $2, $3, $4)",
    [conversationId, testOrganizerId, customer.id, bookingId],
  );

  for (let i = 0; i < 2; i++)
    await pool.query(
      "insert into event_days (id, booking_request_id, event_date) values ($1, $2, $3)",
      [dayIds[i], bookingId, dates[i]],
    );

  const specs = [
    {
      id: quoteIds[0],
      section: sectionIds[0],
      day: dayIds[0],
      date: dates[0],
      version: 1,
      price: 100000,
    },
    {
      id: quoteIds[1],
      section: sectionIds[1],
      day: dayIds[0],
      date: dates[0],
      version: 2,
      price: 150000,
    },
  ];

  for (const quote of specs) {
    if (quote.version === 2)
      await pool.query(
        "update booking_quotations set status = 'superseded', superseded_at = now() where id = $1",
        [quoteIds[0]],
      );

    await pool.query(
      "insert into booking_quotations (id, booking_request_id, version, created_by, previous_quotation_id) values ($1, $2, $3, $4, $5)",
      [
        quote.id,
        bookingId,
        quote.version,
        admin.id,
        quote.version === 2 ? quoteIds[0] : null,
      ],
    );

    for (let i = 0; i < dayIds.length; i++) {
      const section = i === 0 ? quote.section : randomUUID();
      await pool.query(
        "insert into event_days_quotations (id, event_day_id, booking_quotation_id, reviewed_at, day_snapshot, revision_reason) values ($1, $2, $3, now(), $4, $5)",
        [
          section,
          dayIds[i],
          quote.id,
          JSON.stringify({
            eventDate: dates[i],
            guestCount: null,
            startsAt: null,
            endsAt: null,
            setup: null,
            scopeRevision: "fixture",
            pricingRevision: "fixture",
          }),
          quote.version === 2 ? "Revision" : null,
        ],
      );
      await pool.query(
        "insert into event_days_quotations_items (quotation_id, item_type, package_id, name, fixed_price_minor, sort_order, part) values ($1, 'package', $2, 'Original package', $3, 0, 'base')",
        [section, pkg.id, quote.price],
      );
    }

    await pool.query(
      `update event_days d set decision_at=now(), decision_by=q.created_by,
        decision_snapshot=public.event_day_decision_scope(d.id)
        from booking_quotations q join event_days_quotations s on s.booking_quotation_id=q.id
        where q.id=$1 and d.id=s.event_day_id`,
      [quote.id],
    );
    await pool.query(
      "update booking_quotations set status = 'sent', sent_at = now() where id = $1",
      [quote.id],
    );
    await pool.query(
      "insert into messages (conversation_id, sender_id, sender_role, body, quotation_id) values ($1, $2, 'admin', 'Quote ready', $3)",
      [conversationId, admin.id, quote.id],
    );
    const content = {
      type: "quotation_sent" as const,
      payload: {
        bookingRequestId: bookingId,
        conversationId,
        quotationId: quote.id,
        version: quote.version,
      },
    };
    await db.transaction().execute(async (trx) => {
      await createNotificationData(
        trx,
        { userId: customer.id, organizerId: testOrganizerId },
        quote.id,
        content,
      );
      await createNotificationData(
        trx,
        { userId: customer.id, organizerId: testOrganizerId },
        quote.id,
        content,
      );
      await createNotificationData(
        trx,
        { userId: foreign.id, organizerId: testOrganizerId },
        quote.id,
        content,
      );
    });
  }

  await db
    .updateTable("packages")
    .set({ name: "Renamed package", price: 9999 })
    .where("id", "=", pkg.id)
    .execute();
  const items = await pool.query(
    "select quotation_id, name, sum(fixed_price_minor)::integer as total from event_days_quotations_items where quotation_id = any($1::uuid[]) group by quotation_id, name",
    [sectionIds],
  );

  for (const quote of specs) {
    const item = items.rows.find((row) => row.quotation_id === quote.section);

    assert.equal(item?.name, "Original package");
    assert.equal(item?.total, quote.price);
  }

  for (const runtime of [app, edge]) {
    const page = await notifications(customer, undefined, runtime);
    assert.equal(page.unreadCount, 2);

    for (const quote of specs) {
      const notice = page.notifications.find(
        (item) =>
          item.type === "quotation_sent" &&
          item.payload.quotationId === quote.id,
      );

      assert.ok(notice && notice.type === "quotation_sent");
      assert.deepEqual(notice.payload, {
        bookingRequestId: bookingId,
        conversationId,
        quotationId: quote.id,
        version: quote.version,
      });
      assert.deepEqual(notice.booking, {
        eventType: "Wedding",
        preferredDate: quote.date,
      });
    }

    assert.equal(
      (await notifications(foreign, undefined, runtime)).unreadCount,
      0,
    );
  }

  const original = await notifications(customer);

  const target = original.notifications.find(
    (item) =>
      item.type === "quotation_sent" &&
      item.payload.quotationId === quoteIds[0],
  );

  assert.ok(target && target.type === "quotation_sent");

  for (const mismatch of [
    { bookingRequestId: randomUUID() },
    { conversationId: randomUUID() },
    { quotationId: quoteIds[1] },
    { version: 2 },
  ]) {
    await db
      .updateTable("notifications")
      .set({ payload: { ...target.payload, ...mismatch } })
      .where("id", "=", target.id)
      .execute();
    const page = await notifications(customer);
    assert.equal(page.unreadCount, 1);
    assert.ok(!page.notifications.some((item) => item.id === target.id));
  }

  await db
    .updateTable("notifications")
    .set({ payload: target.payload })
    .where("id", "=", target.id)
    .execute();
  assert.equal((await notifications(customer)).unreadCount, 2);
  const thread = await expectStatus(
    await call(`/messages/conversations/${conversationId}`, customer),
    200,
  );
  const body = (await thread.json()) as {
    messages: { quotationId: string | null }[];
  };
  assert.deepEqual(
    new Set(body.messages.map((message) => message.quotationId)),
    new Set(quoteIds),
  );
  await expectStatus(
    await call(`/messages/conversations/${conversationId}`, foreign),
    404,
  );
});

test("successful customer and guest handoffs notify admins once and stale execution adds nothing", async () => {
  const admin = await account("admin");
  const customer = await account("customer");

  for (const guest of [false, true]) {
    const guestIdentityId = guest
      ? (
          await db
            .insertInto("guest_chat_identities")
            .values({
              token_hash: hashSessionToken(randomUUID()),
            })
            .returning("id")
            .executeTakeFirstOrThrow()
        ).id
      : undefined;
    const customerId = guest ? null : customer.id;
    const { id: conversationId } = await db
      .insertInto("conversations")
      .values({
        organizer_id: testOrganizerId,
        customer_id: customerId,
        guest_identity_id: guestIdentityId,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: customerMessageId } = await db
      .insertInto("messages")
      .values({
        conversation_id: conversationId,
        sender_id: customerId,
        sender_role: "customer",
        guest_origin: guest,
        body: "Private inquiry",
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    async function handoff(aiVersion: number) {
      const turnId = randomUUID();
      const handoff = {
        reason: "customer_requested",
        summary: "Private request",
        pending: true,
      } as const;
      const { id: callId } = await startToolCallData(db, {
        turnId,
        toolCallId: "test",
        customerMessageId,
        toolName: "requestHumanHandoff",
        input: handoff,
      });

      return requestHumanHandoffData({
        db,
        scope: {
          conversationId,
          customerId,
          guestIdentityId,
          customerMessageId,
          aiVersion,
        },
        handoff,
        callId,
        turnId,
      });
    }

    const before = await notifications(admin);
    await assert.rejects(handoff(99), /no longer active/);
    assert.deepEqual(await notifications(admin), before);
    const reply = await handoff(0);
    assert.equal((await handoff(0)).id, reply.id);
    const after = await notifications(admin);
    assert.equal(after.unreadCount, before.unreadCount + 1);
    assert.equal(after.notifications[0].type, "human_review_requested");
    assert.deepEqual(after.notifications[0].payload, {
      conversationId,
      organizerId: testOrganizerId,
    });
    const row = await db
      .selectFrom("notifications")
      .select("source_event_id")
      .where("id", "=", after.notifications[0].id)
      .executeTakeFirstOrThrow();
    assert.equal(row.source_event_id, customerMessageId);
  }

  assert.equal((await notifications(customer)).unreadCount, 0);
});

test("rolled-back writes leave no notification and replay preserves its read state", async () => {
  const admin = await account("admin");
  const sourceEventId = randomUUID();
  const content = {
    type: "human_review_requested",
    payload: { conversationId: randomUUID() },
  } as const;

  const write = () =>
    db
      .transaction()
      .execute((trx) =>
        createNotificationData(
          trx,
          { userId: admin.id },
          sourceEventId,
          content,
        ),
      );

  await assert.rejects(
    db.transaction().execute(async (trx) => {
      await createNotificationData(
        trx,
        { userId: admin.id },
        sourceEventId,
        content,
      );
      throw new Error("Roll back this event");
    }),
    /Roll back this event/,
  );
  assert.equal((await notifications(admin)).unreadCount, 0);

  await write();
  const { id } = (await notifications(admin)).notifications[0];
  await expectStatus(
    await call(`/notifications/${id}/read`, admin, "POST", {}),
    204,
  );
  const readPage = await notifications(admin);
  await write();
  assert.deepEqual(await notifications(admin), readPage);

  const { rows } = await sql<{ relrowsecurity: boolean }>`
    SELECT relrowsecurity FROM pg_class WHERE oid = 'public.notifications'::regclass
  `.execute(db);
  assert.equal(rows[0]?.relrowsecurity, true);

  const clientPermissions = await sql`
    SELECT grants.privilege_type
    FROM pg_class AS relation
    CROSS JOIN LATERAL aclexplode(coalesce(relation.relacl, acldefault('r', relation.relowner))) AS grants
    LEFT JOIN pg_roles AS grantee ON grantee.oid = grants.grantee
    WHERE relation.oid = 'public.notifications'::regclass
      AND (grants.grantee = 0 OR grantee.rolname IN ('anon', 'authenticated'))
  `.execute(db);
  assert.deepEqual(clientPermissions.rows, []);
});
