import {
  revisePackageFixture,
  reviseVenueFixture,
  insertVenueFixture,
  insertPackageFixture,
  insertServiceFixture,
  insertDayPackageFixture,
  insertDayVenueFixture,
} from "./helpers/catalog-versions.js";
import { sql } from "kysely";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import {
  overviewAttentionSchema,
  organizerWeekSchema,
  overviewSchema,
} from "@event-management/contracts/organizer-overview";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import {
  quotationPreparationSchema,
  bookingQuotationSchema,
} from "@event-management/contracts/quotations";
import {
  eventPreparationSchema,
  staffTimelineSchema,
  type PreparationAction,
} from "@event-management/contracts/event-preparation";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { getOrganizerWeek } from "../src/services/organizers/overview-today.js";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";

const database = `em_organizer_operations_${randomUUID().replaceAll("-", "")}`;

let app: typeof import("../src/app.js").app;
let edge: typeof import("../src/edge/server.js").app;
let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;

before(async () => {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));

  adminPool = new Pool({ connectionString: url.href });
  await adminPool.query(`create database "${database}"`);
  url.pathname = database;
  pool = new Pool({ connectionString: url.href });

  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }

  setTestConfig({ SUPABASE_DB_URL: url.href });
  ({ app } = await import("../src/app.js"));
  ({ app: edge } = await import("../src/edge/server.js"));
  ({ db } = await import("../src/db/client.js"));
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (adminPool) {
    try {
      await adminPool.query(`drop database if exists "${database}"`);
    } finally {
      await adminPool.end();
    }
  }
});

async function account(
  role: "admin" | "customer" | "super_admin",
  organizerId?: string,
) {
  const token = randomUUID();
  const { id } = await db
    .insertInto("users")
    .values({
      role,
      password_hash: "unused",
      email: `${randomUUID()}@example.test`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: id,
      expires_at: new Date(Date.now() + 3_600_000),
      token_hash: hashSessionToken(token),
    })
    .execute();

  if (organizerId)
    await db
      .insertInto("organizer_memberships")
      .values({ user_id: id, organizer_id: organizerId, role: "admin" })
      .execute();

  const organizer =
    organizerId &&
    (await db
      .selectFrom("organizers")
      .select("slug")
      .where("id", "=", organizerId)
      .executeTakeFirst());

  return {
    id,
    cookie: `em_session=${token}`,
    organizerSlug: organizer ? organizer.slug : undefined,
  };
}

async function call(
  path: string,
  status: number,
  viewer?: { cookie: string; organizerSlug?: string },
  body?: unknown,
  slug?: string,
  runtime = app,
) {
  const result = await runtime.request(`/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(viewer ? { Cookie: viewer.cookie } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(slug || !viewer?.organizerSlug
        ? {}
        : { "X-Organizer-Slug": viewer.organizerSlug }),
      ...(slug ? { "X-Organizer-Slug": slug } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal(result.status, status, await result.clone().text());

  return result.json();
}

async function historicalDraft(
  eventDayId: string,
  actorId: string,
  version: number,
  createdAt: Date,
  pkg: { id: string; name: string; amount: number },
  previous?: { id: string; reason: string },
  discount?: { name: string; amount: number },
) {
  const day = (
    await pool.query<{ booking_request_id: string; event_date: string }>(
      "select booking_request_id, event_date::text from event_days where id=$1",
      [eventDayId],
    )
  ).rows[0]!;
  const header = await db
    .insertInto("booking_quotations")
    .values({
      booking_request_id: day.booking_request_id,
      created_by: actorId,
      version,
      created_at: createdAt,
      previous_quotation_id: previous?.id ?? null,
      expiry_days: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const quote = await db
    .insertInto("event_days_quotations")
    .values({
      event_day_id: eventDayId,
      booking_quotation_id: header.id,
      day_snapshot: JSON.stringify({
        eventDate: day.event_date,
        guestCount: null,
        startsAt: null,
        endsAt: null,
        setup: null,
      }),
      created_at: createdAt,
      reviewed_at: createdAt,
      revision_reason: previous?.reason ?? null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const lines = await db
    .insertInto("event_days_quotations_items")
    .values([
      {
        quotation_id: quote.id,
        part: "base",
        item_type: "package",
        package_id: pkg.id,
        package_version_id: (
          await db
            .selectFrom("packages")
            .select("current_version_id")
            .where("id", "=", pkg.id)
            .executeTakeFirstOrThrow()
        ).current_version_id,
        name: pkg.name,
        fixed_price_minor: pkg.amount,
        unit_price_minor: pkg.amount,
        sort_order: 0,
      },
      ...(discount
        ? [
            {
              quotation_id: quote.id,
              item_type: "discount" as const,
              name: discount.name,
              fixed_price_minor: discount.amount,
              unit_price_minor: discount.amount,
              sort_order: 1,
            },
          ]
        : []),
    ])
    .returning("id")
    .execute();

  return { id: header.id, dayId: quote.id, lineIds: lines.map(({ id }) => id) };
}

async function deliverHistoricalQuote(
  id: string,
  sentAt: Date,
  previousId?: string,
) {
  await db.transaction().execute(async (trx) => {
    if (previousId)
      await trx
        .updateTable("booking_quotations")
        .set({ status: "superseded", superseded_at: sentAt })
        .where("id", "=", previousId)
        .execute();

    await sql`update event_days d set decision_at=${sentAt},
      decision_by=q.created_by, decision_snapshot=public.event_day_decision_scope(d.id)
      from booking_quotations q join event_days_quotations s on s.booking_quotation_id=q.id
      where q.id=${id}::uuid and d.id=s.event_day_id and d.status='requested'`.execute(
      trx,
    );
    await trx
      .updateTable("booking_quotations")
      .set({ status: "sent", sent_at: sentAt })
      .where("id", "=", id)
      .execute();
  });
}

test("persists a storefront inquiry and reply only for the assigned organizer and customer", async () => {
  const [first, second] = await db
    .insertInto("organizers")
    .values([
      { slug: "first-events", name: "First Events", published_at: new Date() },
      {
        slug: "second-events",
        name: "Second Events",
        published_at: new Date(),
      },
    ])
    .returningAll()
    .execute();

  for (const { id } of [first, second])
    await activateOrganizerSubscription(pool, id);

  const [firstAdmin, secondAdmin, customer, otherCustomer, platformAdmin] =
    await Promise.all([
      account("admin", first.id),
      account("admin", second.id),
      account("customer"),
      account("customer"),
      account("super_admin"),
    ]);
  const venueName = "Hilltop Pavilion";
  const venue = await insertVenueFixture(db, {
    organizer_id: second.id,
    slug: "hilltop-pavilion",
    name: venueName,
    published_at: new Date(),
  });
  const privateVenue = await insertVenueFixture(db, {
    organizer_id: first.id,
    slug: "private-hall",
    name: "Private Hall",
  });
  const organizerPath = "/organizer-operations";
  const path = `/organizers/${second.id}/inquiries`;
  const requestedDate = "2099-03-01";
  const input = {
    submissionKey: randomUUID(),
    eventType: "Graduation",
    contactName: "Customer Example",
    phoneNumber: "+63 917 123 4567",
    notes: "We’re planning a gathering for 50 guests.",
    requestedDays: [{ date: requestedDate, guestCount: 50, venueId: venue.id }],
    timeZone: "Asia/Manila",
  };

  await call(path, 401, undefined, input);
  await call(path, 403, platformAdmin, input);
  await call(path, 404, customer, {
    ...input,
    requestedDays: [
      { date: requestedDate, guestCount: 50, venueId: randomUUID() },
    ],
  });

  await call(`/organizers/${first.id}/inquiries`, 404, customer, input);
  await call(`/organizers/${first.id}/inquiries`, 404, customer, {
    ...input,
    requestedDays: [
      { date: requestedDate, guestCount: 50, venueId: privateVenue.id },
    ],
  });

  const initialMessage = input.notes;
  const [receipt, replay] = await Promise.all([
    call(path, 201, customer, input),
    call(path, 201, customer, input),
  ]);
  assert.deepEqual(replay, receipt);
  const { inquiryId, conversationId } = receipt as {
    inquiryId: string;
    conversationId: string;
  };

  const booking = await db
    .selectFrom("booking_requests")
    .selectAll()
    .where("id", "=", inquiryId)
    .executeTakeFirstOrThrow();
  assert.equal(booking.organizer_id, second.id);
  assert.equal(booking.customer_id, customer.id);
  assert.equal(booking.status, "under_review");
  assert.equal(booking.contact_name, input.contactName);
  assert.equal(booking.phone_number, input.phoneNumber);
  assert.equal(booking.notes, input.notes);
  assert.ok(booking.submitted_at);
  const requested = await db
    .selectFrom("event_days")
    .select(["id", "status", "starts_at", "ends_at", "guest_count"])
    .where("booking_request_id", "=", inquiryId)
    .execute();
  assert.equal(requested.length, 1);
  assert.equal(requested[0].status, "requested");
  assert.equal(requested[0].starts_at, null);
  assert.equal(requested[0].ends_at, null);
  assert.equal(requested[0].guest_count, 50);
  assert.equal(
    (
      await db
        .selectFrom("event_days_venue")
        .select("venue_id")
        .where("event_day_id", "=", requested[0].id)
        .executeTakeFirstOrThrow()
    ).venue_id,
    venue.id,
  );
  const conversation = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", conversationId)
    .executeTakeFirstOrThrow();
  assert.equal(conversation.booking_request_id, inquiryId);
  assert.equal(conversation.organizer_id, second.id);
  assert.equal(conversation.customer_id, customer.id);
  const history = await db
    .selectFrom("booking_request_status_history")
    .select("status")
    .where("booking_request_id", "=", inquiryId)
    .execute();
  assert.deepEqual(history, [{ status: "under_review" }]);
  const notifications = await db
    .selectFrom("notifications")
    .select(["recipient_user_id", "organizer_id"])
    .where("source_event_id", "=", inquiryId)
    .execute();
  assert.deepEqual(notifications, [
    { recipient_user_id: secondAdmin.id, organizer_id: second.id },
  ]);

  const { bookingRequests } = await call(
    `${organizerPath}/inquiries`,
    200,
    secondAdmin,
  );
  assert.deepEqual(
    bookingRequests.map(({ id }: { id: string }) => id),
    [inquiryId],
  );
  assert.deepEqual(
    (await call(`${organizerPath}/inquiries`, 200, firstAdmin)).bookingRequests,
    [],
  );
  assert.deepEqual(
    (await call(`${organizerPath}/conversations`, 200, firstAdmin))
      .conversations,
    [],
  );
  await call(`${organizerPath}/inquiries`, 403, customer);
  await call(
    `${organizerPath}/inquiries`,
    403,
    firstAdmin,
    undefined,
    second.slug,
  );
  await call(`${organizerPath}/inquiries/${inquiryId}`, 404, firstAdmin);
  await call(
    `${organizerPath}/conversations/${conversationId}`,
    404,
    firstAdmin,
  );
  const reply = {
    requestId: randomUUID(),
    body: "Thanks for reaching out. We’re available to discuss the event.",
  };
  await call(
    `${organizerPath}/conversations/${conversationId}/messages`,
    404,
    firstAdmin,
    reply,
  );
  const organizerThread = await call(
    `${organizerPath}/conversations/${conversationId}`,
    200,
    secondAdmin,
  );
  assert.deepEqual(
    organizerThread.messages.map(({ body }: { body: string }) => body),
    [initialMessage],
  );
  await call(
    `${organizerPath}/conversations/${conversationId}/messages`,
    201,
    secondAdmin,
    reply,
  );
  await call(
    `${organizerPath}/conversations/${conversationId}/messages`,
    201,
    secondAdmin,
    reply,
  );

  await call(`/messages/conversations/${conversationId}`, 404, otherCustomer);
  await call(`/booking-requests/${inquiryId}`, 404, otherCustomer);
  const customerInquiry = await call(
    `/booking-requests/${inquiryId}`,
    200,
    customer,
  );
  assert.equal(customerInquiry.bookingRequest.organizerName, second.name);
  const desk = await call(
    `${organizerPath}/inquiries/${inquiryId}`,
    200,
    secondAdmin,
  );
  assert.equal("agreedScope" in desk, false);
  assert.deepEqual(desk.bookingRequest, customerInquiry.bookingRequest);
  assert.deepEqual(desk.bookingRequest.inquiryDetails, {
    contact: { name: input.contactName, phoneNumber: input.phoneNumber },
    notes: input.notes,
    budget: null,
  });
  assert.equal(desk.bookingRequest.eventDays.length, 1);
  assert.equal(desk.bookingRequest.eventDays[0].date, requestedDate);
  assert.equal(desk.bookingRequest.eventDays[0].venueId, venue.id);
  assert.equal(desk.bookingRequest.eventDays[0].venueName, venueName);
  assert.equal(desk.bookingRequest.eventDays[0].status, "requested");
  const customerThread = await call(
    `/messages/conversations/${conversationId}`,
    200,
    customer,
  );
  assert.equal(customerThread.conversation.organizerName, second.name);
  assert.deepEqual(
    customerThread.messages.map(({ body }: { body: string }) => body),
    [initialMessage, reply.body],
  );
  const pkg = await insertPackageFixture(db, {
    organizer_id: second.id,
    name: "Example Package",
    slug: "example-package",
    max_guests: 50,
    price: 1000,
  });
  const eventDayId = requested[0].id;
  const originalSent = new Date("2099-01-01T00:00:00.000Z");
  const firstSent = new Date("2099-01-02T01:00:00.000Z");
  const replacementSent = new Date("2099-01-03T01:00:00.000Z");
  const pkgLine = { ...pkg, name: "Example Package", amount: 100000 };
  const original = await historicalDraft(
    eventDayId,
    secondAdmin.id,
    1,
    originalSent,
    pkgLine,
  );
  await deliverHistoricalQuote(original.id, originalSent);
  const deduction = { name: "Early planning discount", amount: 12550 };
  const replaced = await historicalDraft(
    eventDayId,
    secondAdmin.id,
    2,
    firstSent,
    pkgLine,
    { id: original.id, reason: "Apply the planning discount" },
    deduction,
  );
  await deliverHistoricalQuote(replaced.id, firstSent, original.id);
  const reason = "Updated package for the larger guest list";
  const sent = await historicalDraft(
    eventDayId,
    secondAdmin.id,
    3,
    replacementSent,
    { ...pkgLine, amount: 150000 },
    { id: replaced.id, reason },
  );
  await deliverHistoricalQuote(sent.id, replacementSent, replaced.id);
  await db
    .insertInto("messages")
    .values({
      conversation_id: conversationId,
      sender_id: secondAdmin.id,
      sender_role: "admin",
      body: "Updated quotation",
      quotation_id: sent.id,
    })
    .execute();
  const draft = await historicalDraft(
    eventDayId,
    secondAdmin.id,
    4,
    new Date("2099-01-04T01:00:00.000Z"),
    pkgLine,
    { id: sent.id, reason: "Draft changes" },
  );
  const schedulePath = `${organizerPath}/schedule?month=2099-03-01`;
  assert.deepEqual((await call(schedulePath, 200, secondAdmin)).eventDays, []);
  await db
    .updateTable("booking_requests")
    .set({ status: "accepted" })
    .where("id", "=", inquiryId)
    .execute();
  const eventDay = await db
    .updateTable("event_days")
    .set({
      status: "scheduled",
      starts_at: new Date(`${requestedDate}T03:00:00.000Z`),
      ends_at: new Date(`${requestedDate}T04:00:00.000Z`),
    })
    .where("id", "=", requested[0].id)
    .returning("id")
    .executeTakeFirstOrThrow();
  const quotePath = `${organizerPath}/quotations`;
  const list = await call(
    `${quotePath}?limit=2`,
    200,
    secondAdmin,
    undefined,
    second.slug,
  );
  const summary = {
    id: sent.id,
    inquiryId,
    eventDayId,
    dayCount: 1,
    eventDate: requestedDate,
    eventType: input.eventType,
    contactName: input.contactName,
    version: 3,
    status: "sent",
    amountMinor: 150000,
    currency: "PHP",
    sentAt: replacementSent.toISOString(),
    expiredAt: null,
  };
  const earliest = {
    ...summary,
    id: original.id,
    version: 1,
    status: "superseded",
    amountMinor: 100000,
    sentAt: originalSent.toISOString(),
  };
  const replacement = {
    ...summary,
    id: replaced.id,
    version: 2,
    status: "superseded",
    amountMinor: 87450,
    sentAt: firstSent.toISOString(),
  };
  assert.deepEqual(list.quotations, [
    { ...summary, displayExpiresAt: null },
    { ...replacement, displayExpiresAt: null },
    { ...earliest, displayExpiresAt: null },
  ]);
  assert.equal(list.totalBookings, 1);
  assert.equal(list.nextCursor, null);
  assert.deepEqual((await call(quotePath, 200, firstAdmin)).quotations, []);
  const currentPath = `${quotePath}/${sent.id}`;

  const packageItem = (id: string, price: number) => ({
    id,
    type: "package",
    packageId: pkg.id,
    venueId: null,
    serviceId: null,
    name: pkgLine.name,
    description: null,
    fixedPriceMinor: price,
    part: "base",
    addonId: null,
    quantity: 1,
    unitPriceMinor: price,
    totalHours: null,
    sortOrder: 0,
    amountMinor: price,
  });

  const noDeposit = (balanceMinor: number) => ({
    expiresAt: null,
    customerResponse: null,
    withdrawnAt: null,
    downPaymentMinor: null,
    payment: {
      required: false,
      autoConfirm: false,
      appliedCreditMinor: 0,
      paidMinor: 0,
      dueMinor: 0,
      balanceMinor,
      excessMinor: 0,
      unappliedMinor: 0,
      pendingCheckout: false,
      canPay: false,
    },
  });

  const currentDetail = {
    ...summary,
    ...noDeposit(summary.amountMinor),
    conversationId,
    previousVersion: 2,
    revisionReason: reason,
    supersededAt: null,
    items: [packageItem(sent.lineIds[0]!, 150000)],
  };

  const singleDayDetail = ({
    days,
    ...detail
  }: {
    days: Array<{
      eventDayId: string;
      items: unknown[];
      revisionReason: string | null;
    }>;
  } & Record<string, unknown>) => {
    assert.equal(days.length, 1);
    assert.equal(days[0]?.eventDayId, eventDayId);

    return {
      ...detail,
      items: days[0]!.items,
      revisionReason: days[0]!.revisionReason,
    };
  };

  assert.deepEqual(
    singleDayDetail(await call(currentPath, 200, secondAdmin)),
    currentDetail,
  );
  assert.deepEqual(
    singleDayDetail(
      await call(currentPath, 200, secondAdmin, undefined, second.slug, edge),
    ),
    currentDetail,
  );
  assert.deepEqual(
    singleDayDetail(
      await call(`${quotePath}/${replaced.id}`, 200, secondAdmin),
    ),
    {
      ...replacement,
      ...noDeposit(87450),
      conversationId: null,
      previousVersion: 1,
      revisionReason: "Apply the planning discount",
      supersededAt: replacementSent.toISOString(),
      items: [
        packageItem(replaced.lineIds[0]!, 100000),
        {
          ...packageItem(replaced.lineIds[1]!, deduction.amount),
          type: "discount",
          part: null,
          packageId: null,
          name: deduction.name,
          sortOrder: 1,
        },
      ],
    },
  );
  assert.deepEqual(
    singleDayDetail(
      await call(`${quotePath}/${original.id}`, 200, secondAdmin),
    ),
    {
      ...earliest,
      ...noDeposit(earliest.amountMinor),
      conversationId: null,
      previousVersion: null,
      revisionReason: null,
      supersededAt: firstSent.toISOString(),
      items: [packageItem(original.lineIds[0]!, 100000)],
    },
  );
  await call(`${quotePath}/${draft.id}`, 404, secondAdmin);
  await call(currentPath, 401);
  await call(currentPath, 403, customer, undefined, second.slug);
  await call(currentPath, 403, firstAdmin, undefined, second.slug);
  await call(currentPath, 404, firstAdmin, undefined, first.slug, edge);
  await call(`${quotePath}/${randomUUID()}`, 404, secondAdmin);
  await call(`${quotePath}/invalid`, 400, secondAdmin);
  const { eventDays } = await call(schedulePath, 200, secondAdmin);
  assert.equal(eventDays.length, 1);
  assert.equal(eventDays[0].contactName, input.contactName);
  assert.equal(eventDays[0].id, eventDay.id);
  assert.equal(eventDays[0].day, requestedDate);
  assert.equal(eventDays[0].canPrepare, true);
  assert.deepEqual((await call(schedulePath, 200, firstAdmin)).eventDays, []);

  // Each requested day needs at least one selection.
  const firstVenue = await insertVenueFixture(db, {
    organizer_id: first.id,
    slug: "open-hall",
    name: "Open Hall",
    published_at: new Date(),
  });
  const secondReceipt = await call(
    `/organizers/${first.id}/inquiries`,
    201,
    customer,
    {
      ...input,
      submissionKey: randomUUID(),
      requestedDays: [
        { date: requestedDate, guestCount: 50, venueId: firstVenue.id },
      ],
    },
    undefined,
    edge,
  );
  const customerInbox = await call("/messages/conversations", 200, customer);
  assert.deepEqual(
    new Set(
      customerInbox.conversations.map(
        ({ organizerName }: { organizerName: string }) => organizerName,
      ),
    ),
    new Set([first.name, second.name]),
  );
  const firstOrganizerInbox = await call(
    `${organizerPath}/conversations`,
    200,
    firstAdmin,
    undefined,
    undefined,
    edge,
  );
  assert.deepEqual(
    firstOrganizerInbox.conversations.map(({ id }: { id: string }) => id),
    [secondReceipt.conversationId],
  );
  await call(
    `${organizerPath}/conversations/${conversationId}`,
    404,
    firstAdmin,
    undefined,
    undefined,
    edge,
  );
});

test("one inbox pages through linked events, standalone chats and events without chats", async () => {
  const organizer = await db
    .insertInto("organizers")
    .values({
      slug: "conversation-fixture",
      name: "Event Studio",
      published_at: new Date(),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await activateOrganizerSubscription(pool, organizer.id);
  const admin = await account("admin", organizer.id);
  const customer = await account("customer");
  const restricted = await account("customer");
  await db
    .insertInto("organizer_memberships")
    .values({
      organizer_id: organizer.id,
      user_id: restricted.id,
      role: "customer",
    })
    .execute();
  const venue = await insertVenueFixture(db, {
    organizer_id: organizer.id,
    slug: "garden",
    name: "Garden",
    published_at: new Date(),
  });
  const receipt = await call(
    `/organizers/${organizer.id}/inquiries`,
    201,
    customer,
    {
      submissionKey: randomUUID(),
      eventType: "Garden wedding",
      contactName: "Ana Reyes",
      phoneNumber: "09171234567",
      notes: "Can we schedule a garden reception?",
      requestedDays: [
        { date: "2099-04-18", guestCount: 25, venueId: venue.id },
      ],
      timeZone: "Asia/Manila",
    },
  );
  const general = await db
    .insertInto("conversations")
    .values({ organizer_id: organizer.id, customer_id: restricted.id })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("messages")
    .values({
      conversation_id: general.id,
      sender_id: restricted.id,
      sender_role: "customer",
      body: "Standalone question",
    })
    .execute();
  const offline = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      time_zone: "Asia/Manila",
      contact_name: "Mara Cruz",
      phone_number: "09171234567",
      submission_key: randomUUID(),
      event_type: "Birthday lunch",
      status: "under_review",
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await recordSubmissionAudit(pool, offline.id, "manual");
  await db
    .insertInto("event_days")
    .values({
      booking_request_id: offline.id,
      event_date: "2099-03-18",
      status: "requested",
    })
    .execute();
  const path = "/organizer-operations/conversation-inbox";
  const inbox = await call(path, 200, admin);
  assert.equal(inbox.counts.all_open, 3);
  assert.equal(inbox.counts.new, 2);
  assert.equal(inbox.items.length, 3);

  const linked = inbox.items.find(
    (row: { inquiryId: string | null }) => row.inquiryId === receipt.inquiryId,
  );

  assert.equal(linked.conversationId, receipt.conversationId);
  assert.equal(linked.customerName, "Ana Reyes");
  assert.equal(linked.preview, "Can we schedule a garden reception?");
  assert.equal(linked.unreadCount, 1);
  assert.ok(
    inbox.items.some(
      (row: {
        inquiryId: string | null;
        conversationId: string | null;
        customerName: string;
      }) =>
        row.inquiryId === offline.id &&
        row.conversationId === null &&
        row.customerName === "Mara Cruz",
    ),
  );
  assert.ok(
    inbox.items.some(
      (row: { conversationId: string; attention: unknown }) =>
        row.conversationId === general.id && row.attention === null,
    ),
  );
  const queuePath = "/organizer-operations/overview/attention";
  const weekPath = "/organizer-operations/overview/week";

  for (const runtime of [app, edge]) {
    for (const route of [queuePath, weekPath]) {
      await call(route, 401, undefined, undefined, undefined, runtime);
      await call(route, 403, restricted, undefined, organizer.slug, runtime);
    }

    const queue = overviewAttentionSchema.parse(
      await call(queuePath, 200, admin, undefined, undefined, runtime),
    );
    assert.equal(queue.total, 2);
    assert.ok(queue.items.every((item) => item.kind === "new"));
    assert.deepEqual(
      new Set(queue.items.map((item) => item.inquiryId)),
      new Set([offline.id, receipt.inquiryId]),
    );
    const week = organizerWeekSchema.parse(
      await call(weekPath, 200, admin, undefined, undefined, runtime),
    );
    assert.equal(week.hasBookings, true);
    assert.equal(week.month.requests, 2);
    assert.equal(week.month.scheduled, 0);
    assert.deepEqual(week.eventDays, []);
    assert.equal(week.nextDayId, null);
    assert.equal(week.checklist, null);
  }

  const first = await call(`${path}?limit=1`, 200, admin);
  const cursor = encodeURIComponent(first.nextCursor);
  const second = await call(`${path}?limit=2&cursor=${cursor}`, 200, admin);
  assert.deepEqual([...first.items, ...second.items], inbox.items);
  assert.equal(second.nextCursor, null);
  await call(`${path}?filter=new&cursor=${cursor}`, 400, admin);
  const scoped = await call(
    path,
    200,
    restricted,
    undefined,
    organizer.slug,
    edge,
  );
  assert.deepEqual(scoped.items, [linked]);
  await db
    .updateTable("booking_requests")
    .set({ status: "declined" })
    .where("id", "=", offline.id)
    .execute();
  const remaining = overviewAttentionSchema.parse(
    await call(queuePath, 200, admin),
  );
  assert.equal(remaining.total, 1);
  assert.equal(remaining.items[0]?.inquiryId, receipt.inquiryId);

  // A new inquiry may also need a reply and a follow-up. Count it once.
  await db
    .insertInto("inquiry_workflows")
    .values({
      booking_request_id: receipt.inquiryId,
      organizer_id: organizer.id,
      follow_up_due_on: "2000-01-01",
      follow_up_time_zone: "Asia/Manila",
      follow_up_action: "Call about the reception",
    })
    .execute();
  const overlap = overviewAttentionSchema.parse(
    await call(queuePath, 200, admin),
  );
  assert.equal(overlap.total, 1);
  assert.equal(overlap.items[0]?.kind, "follow-up");
  assert.equal(overlap.items[0]?.detail, "Call about the reception");
  const history = await call(`${path}?filter=history`, 200, admin);
  assert.equal(history.counts.all_open, 2);
  assert.equal(history.counts.history, 1);
  assert.deepEqual(
    history.items.map((row: { inquiryId: string }) => row.inquiryId),
    [offline.id],
  );

  await call(path, 401);
  await call(path, 403, customer);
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

test("confirmed organizers can manage private booking lists and per-day preparation", async (t) => {
  const [organizer, other] = await db
    .insertInto("organizers")
    .values([
      { slug: "preparation-events", name: "Preparation Events" },
      { slug: "other-preparation-events", name: "Other Preparation Events" },
    ])
    .returning(["id", "slug"])
    .execute();

  for (const { id } of [organizer, other])
    await activateOrganizerSubscription(pool, id);

  const [owner, admin, otherAdmin, customer, pendingOwner, platform] =
    await Promise.all([
      account("admin", organizer.id),
      account("admin", organizer.id),
      account("admin", other.id),
      account("customer"),
      account("admin"),
      account("super_admin"),
    ]);
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("user_id", "=", owner.id)
    .execute();
  await db
    .insertInto("organizer_memberships")
    .values([
      { user_id: customer.id, organizer_id: organizer.id, role: "customer" },
      { user_id: pendingOwner.id, organizer_id: other.id, role: "owner" },
      { user_id: platform.id, organizer_id: organizer.id, role: "admin" },
    ])
    .execute();

  const fixture = {
    organizer_id: organizer.id,
    customer_id: customer.id,
    event_type: "Wedding",
    time_zone: "Asia/Manila",
    contact_name: "Customer",
    phone_number: "09123456789",
    submitted_at: new Date(),
  };
  const [booking, legacy, unconfirmed, foreign, draft] = await db
    .insertInto("booking_requests")
    .values([
      { ...fixture, submission_key: randomUUID() },
      { ...fixture, status: "accepted" },
      { ...fixture },
      { ...fixture, organizer_id: other.id, status: "accepted" },
      { ...fixture, submitted_at: null },
    ])
    .returning("id")
    .execute();
  await recordSubmissionAudit(pool, booking.id);

  const eventDay = (
    bookingId: string,
    date: string,
    status: "scheduled" | "requested" | "cancelled" = "scheduled",
  ) => ({
    booking_request_id: bookingId,
    event_date: date,
    status,
    starts_at: status === "requested" ? null : `${date}T02:00:00.000Z`,
    ends_at: status === "requested" ? null : `${date}T05:00:00.000Z`,
  });

  const [second, first, cancelled, requested, foreignDay, , legacyDay] =
    await db
      .insertInto("event_days")
      .values([
        eventDay(booking.id, "2000-03-02"),
        { ...eventDay(booking.id, "2000-03-01"), status: "requested" },
        eventDay(booking.id, "2000-03-03", "cancelled"),
        eventDay(booking.id, "2000-03-04", "requested"),
        eventDay(foreign.id, "2000-03-01"),
        eventDay(unconfirmed.id, "2000-03-05", "requested"),
        eventDay(legacy.id, "2000-03-06"),
      ])
      .returning("id")
      .execute();
  const pkg = await insertPackageFixture(db, {
    organizer_id: organizer.id,
    name: "Preparation Package",
    slug: "preparation-package",
    max_guests: 50,
    price: 1000,
  });
  const quoteDate = new Date("2000-02-25T12:00:00.000Z");
  const quote = await historicalDraft(first.id, owner.id, 1, quoteDate, {
    ...pkg,
    name: "Preparation Package",
    amount: 100_000,
  });
  await db
    .insertInto("event_days_quotations")
    .values({
      event_day_id: requested.id,
      booking_quotation_id: quote.id,
      day_snapshot: JSON.stringify({
        eventDate: "2000-03-04",
        guestCount: null,
        startsAt: null,
        endsAt: null,
        setup: null,
      }),
      reviewed_at: quoteDate,
    })
    .execute();
  await db
    .insertInto("event_days_quotations")
    .values({
      event_day_id: second.id,
      booking_quotation_id: quote.id,
      day_snapshot: JSON.stringify({
        eventDate: "2000-03-02",
        guestCount: null,
        startsAt: "2000-03-02T02:00:00.000Z",
        endsAt: "2000-03-02T05:00:00.000Z",
        setup: null,
      }),
      reviewed_at: quoteDate,
    })
    .execute();
  await deliverHistoricalQuote(quote.id, quoteDate);
  await db
    .updateTable("event_days")
    .set({ status: "scheduled" })
    .where("id", "=", first.id)
    .execute();
  await db
    .updateTable("booking_quotations")
    .set({
      customer_response: "accepted",
      responded_by: customer.id,
      responded_at: new Date("2000-02-25T12:01:00.000Z"),
    })
    .where("id", "=", quote.id)
    .execute();
  await db
    .insertInto("inquiry_event_briefs")
    .values({
      booking_request_id: booking.id,
      event_day_id: first.id,
      organizer_id: organizer.id,
      quotation_id: quote.dayId,
      confirmed_by: owner.id,
      evidence: "Signed agreement",
      tasks: JSON.stringify([
        { action: "Existing delivery task", dueOn: null },
      ]),
    })
    .execute();

  function preparationRequest(
    action?: unknown,
    options: {
      bookingId?: string;
      cookie?: string;
      organizerId?: string;
      runtime?: typeof app;
    } = {},
  ) {
    const {
      bookingId = booking.id,
      cookie = admin.cookie,
      organizerId = organizer.id,
      runtime = app,
    } = options;

    return runtime.request(
      `/v1/organizer-operations/inquiries/${bookingId}/preparation`,
      {
        method: action === undefined ? "GET" : "POST",
        headers: {
          Cookie: cookie,
          "X-Organizer-Id": organizerId,
          ...(action === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        body: action === undefined ? undefined : JSON.stringify(action),
      },
    );
  }

  async function read(
    action?: PreparationAction,
    options?: Parameters<typeof preparationRequest>[1],
  ) {
    const response = await preparationRequest(action, options);

    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");

    return eventPreparationSchema.parse(await response.json());
  }

  async function reject(
    status: number,
    action?: unknown,
    options?: Parameters<typeof preparationRequest>[1],
  ) {
    const response = await preparationRequest(action, options);
    assert.equal(response.status, status, await response.clone().text());
  }

  const task = {
    kind: "add_task",
    task: "Choose caterer",
    notes: null,
    dueAt: null,
    isRequired: true,
  } as const;
  const requirement = {
    kind: "add_requirement",
    requirement: "Guest list",
    description: null,
    notes: "Include meal preferences",
    isRequired: true,
    dueAt: "2000-02-25T12:00:00.000Z",
  } as const;

  const revision = (item: { id: string; updatedAt: string }) => ({
    id: item.id,
    expectedUpdatedAt: item.updatedAt,
  });

  const schedulePath = "/organizer-operations/schedule?month=2000-03-01";

  await t.test(
    "overview keeps seven Manila dates across months and skips finished events only in the feature",
    async () => {
      const weekAt = (instant: string) =>
        getOrganizerWeek(db, organizer.id, new Date(instant));

      const beforeMidnight = await weekAt("2000-02-28T15:59:59Z");
      assert.equal(beforeMidnight.today, "2000-02-28");
      assert.deepEqual(
        beforeMidnight.eventDays.map((day) => day.id),
        [first.id, second.id],
      );
      const leapDay = await weekAt("2000-02-28T16:00:00Z");
      assert.equal(leapDay.today, "2000-02-29");
      assert.deepEqual(
        leapDay.eventDays.map((day) => day.id),
        [first.id, second.id, legacyDay.id],
      );
      assert.equal(leapDay.nextDayId, first.id);
      assert.equal(leapDay.month.scheduled, 0);

      const afterFirst = await weekAt("2000-03-01T05:00:00Z");
      assert.equal(afterFirst.eventDays[0]?.id, first.id);
      assert.equal(afterFirst.nextDayId, second.id);
      assert.equal(afterFirst.month.scheduled, 3);
      const quiet = await weekAt("2000-03-06T05:00:00Z");
      assert.equal(quiet.nextDayId, null);
      assert.equal(quiet.checklist, null);
    },
  );

  await t.test(
    "requires a scheduled day and denies other workspaces, drafts and inquiry-only members",
    async () => {
      assert.equal(
        (await read(undefined, { bookingId: legacy.id })).bookingId,
        legacy.id,
      );
      const initial = await read(undefined, {
        cookie: owner.cookie,
        runtime: edge,
      });
      assert.equal(initial.timeZone, "Asia/Manila");
      assert.equal(initial.contactName, "Customer");
      assert.equal(initial.eventType, "Wedding");
      assert.deepEqual(
        initial.days.map(({ id }) => id),
        [first.id, second.id],
      );
      assert.deepEqual(initial.tasks, []);
      assert.deepEqual(initial.requirements, []);
      assert.deepEqual(initial.activities, []);

      for (const [status, options] of [
        [401, { cookie: "" }],
        [403, { cookie: customer.cookie }],
        [
          403,
          {
            cookie: pendingOwner.cookie,
            organizerId: other.id,
            bookingId: foreign.id,
          },
        ],
        [403, { cookie: platform.cookie }],
        [403, { cookie: otherAdmin.cookie }],
        [404, { cookie: otherAdmin.cookie, organizerId: other.id }],
        [404, { bookingId: unconfirmed.id }],
        [404, { bookingId: draft.id }],
      ] as const) {
        await reject(status, undefined, options);
        await reject(status, task, options);
      }

      await reject(400, { action: task });
      await reject(400, { ...task, dueAt: "invalid" });
    },
  );

  await t.test(
    "keeps undated tasks last and saves task changes and automatic receipts independently of the schedule",
    async () => {
      await read(task);
      await read({
        ...task,
        task: "Pick backup decor",
        dueAt: "2000-02-20T05:00:00.000Z",
        isRequired: false,
      });
      const { tasks } = await read({
        ...task,
        task: "Confirm venue",
        dueAt: "2000-02-22T05:00:00.000Z",
      });
      assert.deepEqual(
        tasks.map((item) => item.task),
        ["Pick backup decor", "Confirm venue", "Choose caterer"],
      );
      assert.deepEqual(
        tasks.map((item) => item.isRequired),
        [false, true, true],
      );
      assert.ok(tasks[0].dueAt && Date.parse(tasks[0].dueAt) < Date.now());
      assert.equal(tasks[0].completedAt, null);
      assert.equal(tasks[2].dueAt, null);

      const edit = {
        ...task,
        ...revision(tasks[2]),
        kind: "edit_task",
        task: "Choose caterer and confirm capacity",
      } as const;
      const edits = await Promise.all([
        preparationRequest(edit),
        preparationRequest({ ...edit, notes: "Call again" }),
      ]);
      assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
      const edited = (await read()).tasks[2];
      assert.equal(edited.task, edit.task);
      assert.ok(edited.updatedAt > tasks[2].updatedAt);
      await reject(409, {
        kind: "set_task_completion",
        ...revision(tasks[2]),
        completed: true,
      });
      await reject(
        404,
        { ...edit, ...revision(edited) },
        { bookingId: legacy.id },
      );

      const completed = (
        await read({
          kind: "set_completion",
          target: "task",
          ...revision(edited),
          completed: true,
        })
      ).tasks[2];
      assert.ok(completed.completedAt);
      assert.deepEqual((await read()).tasks[2], completed);
      const week = await getOrganizerWeek(
        db,
        organizer.id,
        new Date("2000-03-01T03:00:00Z"),
      );
      assert.equal(week.nextDayId, first.id);
      assert.deepEqual(week.checklist, { done: 1, total: 3 });
      await read({
        kind: "set_task_completion",
        ...revision(completed),
        completed: false,
      });
      assert.equal((await read()).tasks[2].completedAt, null);

      await read({ ...requirement, requirement: "Program", dueAt: null });
      const list = await read(requirement, { runtime: edge });
      const [guestList] = list.requirements;
      assert.deepEqual(
        list.requirements.map((item) => item.requirement),
        ["Guest list", "Program"],
      );
      assert.equal(guestList.receivedAt, null);
      assert.ok(guestList.dueAt && Date.parse(guestList.dueAt) < Date.now());
      assert.deepEqual(
        list.days.map((day) => day.id),
        [first.id, second.id],
      );
      const receipt = {
        kind: "mark_received",
        ...revision(guestList),
      } as const;
      await reject(404, receipt, { bookingId: legacy.id });
      await reject(400, { ...receipt, receivedAt: requirement.dueAt });
      await reject(400, { ...receipt, receivedVia: "Messenger" });
      await reject(400, { ...receipt, notes: "Replace notes" });
      const beforeReceipt = Date.now();
      const received = (await read(receipt)).requirements[0];
      assert.ok(received.receivedAt);
      assert.ok(Date.parse(received.receivedAt) >= beforeReceipt);
      assert.ok(Date.parse(received.receivedAt) <= Date.now());
      assert.equal(received.notes, requirement.notes);
      await reject(409, receipt);
      await reject(409, { ...receipt, ...revision(received) });
      assert.deepEqual((await read()).requirements[0], received);

      await read({
        ...requirement,
        ...revision(received),
        kind: "edit_requirement",
        description: "Final guests and meal preferences",
        notes: received.notes,
      });
      const revised = (await read()).requirements[0];
      assert.equal(revised.description, "Final guests and meal preferences");
      assert.equal(revised.receivedAt, received.receivedAt);

      const reopenRequirement = {
        kind: "set_completion",
        target: "requirement",
        ...revision(revised),
        completed: false,
      } as const;
      await reject(404, reopenRequirement, { bookingId: legacy.id });
      const reopened = (await read(reopenRequirement, { runtime: edge }))
        .requirements[0];
      assert.equal(reopened.receivedAt, null);
      assert.equal(reopened.notes, revised.notes);
      assert.equal(reopened.description, revised.description);
      assert.equal(reopened.dueAt, revised.dueAt);
      assert.equal(reopened.isRequired, revised.isRequired);
      assert.ok(reopened.updatedAt > revised.updatedAt);
      await reject(409, { ...reopenRequirement, ...revision(reopened) });
      await reject(409, { ...reopenRequirement, completed: true });
      const receivedAgain = (
        await read({
          ...reopenRequirement,
          ...revision(reopened),
          completed: true,
        })
      ).requirements[0];
      assert.ok(receivedAgain.receivedAt);
      assert.deepEqual((await read()).requirements[0], receivedAgain);
    },
  );

  await t.test(
    "keeps timelines separate and validates edits without mutating the operational schedule",
    async () => {
      const originalSchedule = await call(schedulePath, 200, admin);
      assert.deepEqual(
        originalSchedule.eventDays.map(
          ({ id, canPrepare }: { id: string; canPrepare: boolean }) => [
            id,
            canPrepare,
          ],
        ),
        [
          [first.id, true],
          [second.id, true],
          [legacyDay.id, true],
        ],
      );
      const originalBooking = await db
        .selectFrom("booking_requests")
        .selectAll()
        .where("id", "=", booking.id)
        .executeTakeFirstOrThrow();
      const originalHandoff = await db
        .selectFrom("inquiry_event_briefs")
        .selectAll()
        .where("booking_request_id", "=", booking.id)
        .executeTakeFirstOrThrow();
      const originalQuotation = await db
        .selectFrom("event_days_quotations")
        .selectAll()
        .where("id", "=", quote.dayId)
        .executeTakeFirstOrThrow();
      const sharedLists = await read();

      const activity = {
        kind: "add_activity",
        eventDayId: first.id,
        activity: "Staff arrival",
        description: null,
        scheduledAt: "2000-02-29T16:15:00.000Z",
      } as const;
      await reject(400, {
        ...activity,
        scheduledAt: "2000-03-01T16:00:00.000Z",
      });
      await reject(404, { ...activity, eventDayId: foreignDay.id });
      await reject(409, { ...activity, eventDayId: cancelled.id });
      await reject(409, { ...activity, eventDayId: requested.id });
      await read({
        ...activity,
        eventDayId: second.id,
        activity: "Pack supplies",
        scheduledAt: "2000-03-02T03:00:00.000Z",
      });
      await read({
        ...activity,
        activity: "Decorate venue",
        scheduledAt: "2000-03-01T04:00:00.000Z",
      });
      const prepared = await read(activity);
      assert.deepEqual(
        prepared.days.map((item) => item.id),
        [first.id, second.id],
      );
      assert.deepEqual(
        prepared.activities.map((item) => [
          item.eventDayId,
          item.activity,
          item.status,
        ]),
        [
          [first.id, "Staff arrival", "pending"],
          [first.id, "Decorate venue", "pending"],
          [second.id, "Pack supplies", "pending"],
        ],
      );
      assert.deepEqual(prepared.tasks, sharedLists.tasks);
      assert.deepEqual(prepared.requirements, sharedLists.requirements);

      const [pending] = prepared.activities;
      const edit = {
        ...activity,
        ...revision(pending),
        kind: "edit_activity",
        description: "Use the side entrance",
      } as const;
      await reject(409, { ...edit, eventDayId: second.id });
      await reject(409, { ...edit, eventDayId: foreignDay.id });
      await reject(409, { kind: "reopen_activity", ...revision(pending) });
      await reject(
        404,
        { kind: "complete_activity", ...revision(pending) },
        { bookingId: legacy.id },
      );
      const edited = (await read(edit)).activities[0];
      assert.equal(edited.description, edit.description);
      await reject(409, { kind: "complete_activity", ...revision(pending) });
      const beforeCompletion = Date.now();
      const completed = (
        await read({
          kind: "set_completion",
          target: "activity",
          completed: true,
          ...revision(edited),
        })
      ).activities[0];
      assert.equal(completed.status, "completed");
      assert.ok(
        completed.finishedAt &&
          Date.parse(completed.finishedAt) >= beforeCompletion,
      );
      assert.ok(Date.parse(completed.finishedAt) <= Date.now());
      await reject(409, { kind: "complete_activity", ...revision(completed) });

      const earlyFinish = "2000-02-29T16:00:00.000Z";
      await reject(400, {
        kind: "edit_finish_time",
        ...revision(completed),
        finishedAt: earlyFinish,
      });
      await reject(400, {
        ...edit,
        ...revision(completed),
        finishedAt: earlyFinish,
      });
      assert.equal(completed.scheduledAt, activity.scheduledAt);
      assert.deepEqual((await read()).activities[0], completed);
      const reopened = (
        await read({
          kind: "set_completion",
          target: "activity",
          completed: false,
          ...revision(completed),
        })
      ).activities[0];
      assert.equal(reopened.status, "pending");
      assert.equal(reopened.finishedAt, null);
      assert.deepEqual((await read()).activities[0], reopened);

      for (const [status, finishedAt] of [
        ["completed", null],
        ["pending", earlyFinish],
      ])
        await assert.rejects(
          pool.query(
            "UPDATE event_timeline_items SET status = $1, finished_at = $2 WHERE id = $3",
            [status, finishedAt, reopened.id],
          ),
          { code: "23514" },
        );

      await assert.rejects(
        pool.query(
          "UPDATE event_timeline_items SET status = 'past_due' WHERE id = $1",
          [reopened.id],
        ),
        { code: "22P02" },
      );
      assert.deepEqual(await call(schedulePath, 200, admin), originalSchedule);
      assert.deepEqual(
        await db
          .selectFrom("booking_requests")
          .selectAll()
          .where("id", "=", booking.id)
          .executeTakeFirstOrThrow(),
        originalBooking,
      );
      assert.deepEqual(
        await db
          .selectFrom("inquiry_event_briefs")
          .selectAll()
          .where("booking_request_id", "=", booking.id)
          .executeTakeFirstOrThrow(),
        originalHandoff,
      );
      assert.deepEqual(
        await db
          .selectFrom("event_days_quotations")
          .selectAll()
          .where("id", "=", quote.dayId)
          .executeTakeFirstOrThrow(),
        originalQuotation,
      );

      await db
        .updateTable("event_days")
        .set({ status: "cancelled" })
        .where("id", "=", first.id)
        .execute();
      await reject(409, { kind: "complete_activity", ...revision(reopened) });
      assert.deepEqual(
        (await read()).activities.map((item) => item.eventDayId),
        [second.id],
      );
    },
  );

  await t.test(
    "shares only explicitly visible preparation and preserves state",
    async () => {
      const initial = await read();
      assert.ok(initial.tasks.every((item) => !item.isCustomerVisible));
      assert.ok(initial.requirements.every((item) => !item.isCustomerVisible));
      assert.ok(initial.activities.every((item) => !item.isCustomerVisible));
      const taskBefore = initial.tasks[0];
      const taskShared = (
        await read({
          kind: "set_visibility",
          target: "task",
          ...revision(taskBefore),
          isCustomerVisible: true,
        })
      ).tasks[0];
      assert.equal(taskShared.isCustomerVisible, true);
      assert.equal(taskShared.completedAt, taskBefore.completedAt);
      await reject(409, {
        kind: "set_visibility",
        target: "task",
        ...revision(taskBefore),
        isCustomerVisible: false,
      });
      const reqBefore = initial.requirements[0];
      const reqShared = (
        await read({
          kind: "set_visibility",
          target: "requirement",
          ...revision(reqBefore),
          isCustomerVisible: true,
        })
      ).requirements[0];
      assert.equal(reqShared.receivedAt, reqBefore.receivedAt);
      const activityBefore = initial.activities[0];
      const activityShared = (
        await read({
          kind: "set_visibility",
          target: "activity",
          ...revision(activityBefore),
          isCustomerVisible: true,
        })
      ).activities[0];
      assert.equal(activityShared.finishedAt, activityBefore.finishedAt);
      const conversation = await db
        .insertInto("conversations")
        .values({
          organizer_id: organizer.id,
          customer_id: customer.id,
          booking_request_id: booking.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const path = `/v1/messages/conversations/${conversation.id}/preparation`;
      const response = await app.request(path, {
        headers: { Cookie: customer.cookie },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      const data = await response.json();
      assert.deepEqual(data, {
        timeZone: "Asia/Manila",
        tasks: [
          {
            task: taskShared.task,
            isRequired: taskShared.isRequired,
            dueAt: taskShared.dueAt,
            completed: taskShared.completedAt !== null,
          },
        ],
        requirements: [
          {
            requirement: reqShared.requirement,
            description: reqShared.description,
            isRequired: reqShared.isRequired,
            dueAt: reqShared.dueAt,
            received: reqShared.receivedAt !== null,
          },
        ],
        activities: [
          {
            eventDayId: activityShared.eventDayId,
            eventDay: "2000-03-02",
            scheduledAt: activityShared.scheduledAt,
            activity: activityShared.activity,
            description: activityShared.description,
          },
        ],
      });
      assert.equal(
        (await app.request(path, { headers: { Cookie: otherAdmin.cookie } }))
          .status,
        404,
      );
      await read({
        kind: "set_visibility",
        target: "task",
        ...revision(taskShared),
        isCustomerVisible: false,
      });
      const hidden = await app.request(path, {
        headers: { Cookie: customer.cookie },
      });
      assert.deepEqual((await hidden.json()).tasks, []);

      const created = (
        await read({
          ...requirement,
          requirement: "Shared on creation",
          isCustomerVisible: true,
        })
      ).requirements.find((item) => item.requirement === "Shared on creation");

      assert.ok(created?.isCustomerVisible);

      const edited = (
        await read({
          kind: "edit_requirement",
          ...revision(created),
          requirement: created.requirement,
          description: "Edited description",
          notes: created.notes,
          dueAt: created.dueAt,
          isRequired: created.isRequired,
        })
      ).requirements.find((item) => item.id === created.id);

      assert.ok(edited?.isCustomerVisible);
      assert.equal(edited.description, "Edited description");
    },
  );

  await t.test(
    "shares exactly one day and revokes staff links without changing progress",
    async () => {
      const [day, sibling, unrelated] = await db
        .insertInto("event_days")
        .values(
          [
            {
              booking_request_id: booking.id,
              starts_at: "2000-03-07T00:00:00Z",
              ends_at: "2000-03-07T03:00:00Z",
            },
            {
              booking_request_id: booking.id,
              starts_at: "2000-03-07T04:00:00Z",
              ends_at: "2000-03-07T06:00:00Z",
            },
            {
              booking_request_id: foreign.id,
              starts_at: "2000-03-07T00:00:00Z",
              ends_at: "2000-03-07T03:00:00Z",
            },
          ].map((fields) => ({
            ...fields,
            event_date: "2000-03-07",
            status: "scheduled",
          })),
        )
        .returning("id")
        .execute();

      const [activity, unrelatedActivity] = await db
        .insertInto("event_timeline_items")
        .values([
          {
            event_day_id: day.id,
            activity: "Sound check",
            description: "Private activity notes",
            is_customer_visible: true,
            scheduled_at: "2000-03-07T00:30:00Z",
          },
          {
            event_day_id: unrelated.id,
            activity: "Other booking activity",
            scheduled_at: "2000-03-07T00:30:00Z",
          },
        ])
        .returningAll()
        .execute();

      async function manage(
        action: string,
        {
          actor = admin,
          eventDayId = day.id,
          scope = organizer.id,
          runtime = app,
        } = {},
      ) {
        return runtime.request(
          `/v1/organizer-operations/inquiries/${booking.id}/preparation/days/${eventDayId}/staff-link`,
          {
            method: "POST",
            headers: {
              Cookie: actor.cookie,
              "X-Organizer-Id": scope,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ action }),
          },
        );
      }

      async function publicRequest(
        token?: string,
        action?: unknown,
        runtime = app,
      ) {
        return runtime.request("/v1/staff-timeline", {
          method: action === undefined ? "GET" : "POST",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(action === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          body: action === undefined ? undefined : JSON.stringify(action),
        });
      }

      async function link(response: Response) {
        assert.equal(response.status, 200);
        assert.equal(
          response.headers.get("Cache-Control"),
          "private, no-store",
        );
        const { url } = await response.json();
        const parsed = new URL(url);
        assert.equal(parsed.pathname, "/staff-timeline");
        assert.equal(parsed.search, "");

        const token = parsed.hash.slice(1);
        assert.ok(/^[A-Za-z0-9_-]{43}$/.test(token));
        assert.equal(Buffer.from(token, "base64url").byteLength, 32);

        return token;
      }

      assert.equal((await manage("create", { actor: customer })).status, 403);
      assert.equal((await manage("create", { actor: otherAdmin })).status, 403);
      assert.equal(
        (await manage("create", { actor: otherAdmin, scope: other.id })).status,
        404,
      );
      assert.equal(
        (await manage("create", { actor: { ...admin, cookie: "" } })).status,
        401,
      );
      assert.equal(
        (await manage("create", { eventDayId: unrelated.id })).status,
        404,
      );
      assert.equal((await publicRequest()).status, 404);
      assert.equal((await manage("copy")).status, 409);
      assert.equal(
        (await read()).days.find((item) => item.id === day.id)?.hasStaffLink,
        false,
      );

      for (const credential of [day.id, randomBytes(32).toString("base64url")])
        assert.equal((await publicRequest(credential)).status, 404);

      const [token, duplicate] = await Promise.all([
        manage("create", { actor: owner }).then(link),
        manage("create", { runtime: edge }).then(link),
      ]);
      assert.ok(token === duplicate);
      assert.ok(token === (await manage("copy").then(link)));
      assert.ok(token === (await manage("copy", { runtime: edge }).then(link)));
      assert.equal(
        (await app.request(`/v1/staff-timeline?token=${token}`)).status,
        404,
      );
      assert.equal(
        (await read()).days.find((item) => item.id === day.id)?.hasStaffLink,
        true,
      );
      assert.equal(
        (await read()).days.find((item) => item.id === sibling.id)
          ?.hasStaffLink,
        false,
      );

      const response = await publicRequest(token, undefined, edge);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      const payload = await response.json();
      assert.deepEqual(Object.keys(payload).sort(), [
        "activities",
        "day",
        "endsAt",
        "eventType",
        "startsAt",
        "timeZone",
      ]);
      const shared = staffTimelineSchema.parse(payload);
      assert.equal(shared.day, "2000-03-07");
      assert.equal(shared.eventType, "Wedding");
      assert.deepEqual(
        shared.activities.map(({ id }) => id),
        [activity.id],
      );
      assert.deepEqual(Object.keys(payload.activities[0]).sort(), [
        "activity",
        "finishedAt",
        "id",
        "scheduledAt",
        "status",
        "updatedAt",
      ]);

      const emptyToken = await manage("create", {
        eventDayId: sibling.id,
      }).then(link);
      const empty = staffTimelineSchema.parse(
        await (await publicRequest(emptyToken)).json(),
      );
      assert.deepEqual(empty.activities, []);
      const change = { ...revision(shared.activities[0]), completed: true };
      assert.equal((await publicRequest(undefined, change)).status, 404);
      assert.equal((await publicRequest(emptyToken, change)).status, 404);
      assert.equal(
        (await publicRequest(token, { ...change, id: unrelatedActivity.id }))
          .status,
        404,
      );

      for (const fields of [
        { finishedAt: shared.startsAt },
        { scheduledAt: shared.startsAt },
        { activity: "Edited" },
        { kind: "set_completion", target: "task" },
        { position: 0 },
      ])
        assert.equal(
          (await publicRequest(token, { ...change, ...fields })).status,
          400,
        );

      const writes = await Promise.all([
        publicRequest(token, change),
        publicRequest(token, change, edge),
      ]);
      assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 409]);

      const saved = await writes.find((result) => result.ok)!.json();

      assert.ok(saved.finishedAt);
      assert.equal(saved.scheduledAt, shared.activities[0].scheduledAt);
      assert.equal(
        (await read()).activities.find((item) => item.id === activity.id)
          ?.finishedAt,
        saved.finishedAt,
      );

      async function waitForBookingWriters(expected: number) {
        const deadline = Date.now() + 5_000;

        do {
          const {
            rows: [row],
          } = await pool.query(
            `select count(*)::int as waiting
             from pg_stat_activity
             where datname = current_database()
               and wait_event_type = 'Lock'
               and query like '%for update of "b"%'`,
          );

          if (row.waiting === expected) return;

          await new Promise((resolve) => setTimeout(resolve, 20));
        } while (Date.now() < deadline);

        assert.fail(
          `Expected ${expected} requests waiting on the booking lock`,
        );
      }

      const blocker = await pool.connect();
      let rotation: Promise<Response> | undefined;
      let inFlight: Promise<Response> | undefined;

      try {
        await blocker.query("begin");
        await blocker.query(
          "select id from booking_requests where id = $1 for update",
          [booking.id],
        );
        rotation = manage("replace", { actor: owner });
        await waitForBookingWriters(1);
        inFlight = publicRequest(token, {
          ...revision(saved),
          completed: false,
        });
        await waitForBookingWriters(2);
      } finally {
        await blocker.query("rollback");
        blocker.release();
      }

      const replacement = await rotation!.then(link);

      assert.equal((await inFlight!).status, 404);
      assert.ok(replacement !== token);
      const unavailable = await publicRequest(token);
      assert.equal(unavailable.status, 404);
      assert.deepEqual(await unavailable.json(), {
        error: "Staff link unavailable",
      });
      assert.equal(
        (await publicRequest(token, { ...revision(saved), completed: false }))
          .status,
        404,
      );
      assert.equal(
        (await (await publicRequest(replacement)).json()).activities[0]
          .finishedAt,
        saved.finishedAt,
      );

      const reopened = await publicRequest(replacement, {
        ...revision(saved),
        completed: false,
      });
      assert.equal(reopened.status, 200);
      assert.equal((await reopened.json()).finishedAt, null);
      assert.equal((await publicRequest(replacement, change)).status, 409);
      assert.equal((await manage("delete")).status, 200);
      assert.equal((await publicRequest(replacement)).status, 404);
      assert.equal((await publicRequest(replacement, change)).status, 404);
      assert.equal((await manage("copy")).status, 409);
      const fresh = await manage("create").then(link);
      assert.ok(fresh !== token && fresh !== replacement);

      for (const old of [token, replacement, `${fresh.slice(0, -1)}!`])
        assert.equal((await publicRequest(old)).status, 404);

      await db
        .updateTable("event_days")
        .set({ status: "cancelled" })
        .where("id", "=", day.id)
        .execute();
      assert.equal((await publicRequest(fresh)).status, 404);
      assert.equal((await manage("create")).status, 404);
      assert.equal((await publicRequest(emptyToken)).status, 200);

      await db
        .updateTable("booking_requests")
        .set({ status: "cancelled" })
        .where("id", "=", booking.id)
        .execute();
      assert.equal((await publicRequest(emptyToken)).status, 404);
      assert.equal(
        (await manage("copy", { eventDayId: sibling.id })).status,
        404,
      );
    },
  );

  const openapi = await app.request("/openapi.json");
  assert.equal(openapi.status, 200, await openapi.clone().text());
  const { paths } = await openapi.json();
  const path = paths["/v1/organizer-operations/inquiries/{id}/preparation"];
  assert.ok(path.get.responses["200"]);
  assert.ok(path.post.responses["200"]);
  assert.ok(path.post.requestBody.content["application/json"].schema.oneOf);
  assert.ok(paths["/v1/staff-timeline"].get.responses["200"]);
  assert.equal(
    paths["/v1/staff-timeline"].post.requestBody.content["application/json"]
      .schema.additionalProperties,
    false,
  );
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
      await import("../src/services/quotations/daily-quotation.js");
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
