import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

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
  const [firstAdmin, secondAdmin, customer, otherCustomer, platformAdmin] =
    await Promise.all([
      account("admin", first.id),
      account("admin", second.id),
      account("customer"),
      account("customer"),
      account("super_admin"),
    ]);
  const venueName = "Hilltop Pavilion";
  const venue = await db
    .insertInto("venues")
    .values({
      organizer_id: second.id,
      slug: "hilltop-pavilion",
      name: venueName,
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const privateVenue = await db
    .insertInto("venues")
    .values({
      organizer_id: first.id,
      slug: "private-hall",
      name: "Private Hall",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const organizerPath = "/organizer-operations";
  const path = `/organizers/${second.id}/inquiries`;
  const requestedDate = "2099-03-01";
  const input = {
    submissionKey: randomUUID(),
    eventType: "Graduation",
    contactName: "Customer Example",
    phoneNumber: "+63 917 123 4567",
    notes: "We’re planning a gathering for 50 guests.",
    requestedDays: [{ date: requestedDate }],
    timeZone: "Asia/Manila",
    venueMode: "catalog",
    venueId: venue.id,
  };

  await call(path, 401, undefined, input);
  await call(path, 403, platformAdmin, input);
  await call(path, 404, customer, {
    ...input,
    venueId: randomUUID(),
  });

  await call(`/organizers/${first.id}/inquiries`, 404, customer, input);
  await call(`/organizers/${first.id}/inquiries`, 404, customer, {
    ...input,
    venueId: privateVenue.id,
  });

  const initialMessage = `${input.notes}\n\nListings: ${venueName}`;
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
  assert.equal(
    (booking.inquiry_details as { notes: string }).notes,
    input.notes,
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
  const pkg = await db
    .insertInto("packages")
    .values({
      organizer_id: second.id,
      name: "Example Package",
      slug: "example-package",
      max_guests: 50,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const quotation = await db
    .insertInto("quotations")
    .values({
      booking_request_id: inquiryId,
      offered_package_id: pkg.id,
      version: 1,
      base_amount_minor: 100000,
      total_amount_minor: 100000,
      created_by: secondAdmin.id,
      created_at: new Date("2099-01-01T00:00:00.000Z"),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const firstSent = new Date("2099-01-02T01:00:00.000Z");
  const replacementSent = new Date("2099-01-03T01:00:00.000Z");
  const deduction = {
    id: randomUUID(),
    kind: "deduction",
    direction: "deduct",
    description: "Early planning discount",
    amountMinor: 12550,
  };
  const replaced = await db
    .insertInto("quotations")
    .values({
      booking_request_id: inquiryId,
      offered_package_id: pkg.id,
      version: 2,
      base_amount_minor: 100000,
      total_amount_minor: 87450,
      items: JSON.stringify([deduction]),
      status: "superseded",
      created_by: secondAdmin.id,
      created_at: firstSent,
      sent_at: firstSent,
      superseded_at: replacementSent,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const sent = await db
    .insertInto("quotations")
    .values({
      booking_request_id: inquiryId,
      offered_package_id: pkg.id,
      version: 3,
      base_amount_minor: 150000,
      total_amount_minor: 150000,
      status: "sent",
      created_by: secondAdmin.id,
      created_at: replacementSent,
      sent_at: replacementSent,
      previous_quotation_id: replaced.id,
      revision_reason: "Updated package for the larger guest list",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const eventDay = await db
    .insertInto("events_day")
    .values({
      booking_request_id: inquiryId,
      day: requestedDate,
      starts_at: new Date(`${requestedDate}T03:00:00.000Z`),
      ends_at: new Date(`${requestedDate}T04:00:00.000Z`),
    })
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
    eventType: input.eventType,
    contactName: input.contactName,
    version: 3,
    status: "sent",
    amountMinor: 150000,
    currency: "PHP",
    sentAt: replacementSent.toISOString(),
  };
  assert.deepEqual(list.quotations, [
    summary,
    {
      ...summary,
      id: replaced.id,
      version: 2,
      status: "superseded",
      amountMinor: 87450,
      sentAt: firstSent.toISOString(),
    },
  ]);
  assert.ok(list.nextCursor);
  const next = `${quotePath}?limit=2&cursor=${encodeURIComponent(list.nextCursor)}`;
  const legacy = {
    ...summary,
    id: quotation.id,
    version: 1,
    status: "draft",
    amountMinor: 100000,
    sentAt: null,
  };
  assert.deepEqual(await call(next, 200, secondAdmin), {
    quotations: [legacy],
    nextCursor: null,
  });
  await call(next, 400, firstAdmin);
  assert.deepEqual((await call(quotePath, 200, firstAdmin)).quotations, []);
  const currentPath = `${quotePath}/${sent.id}`;
  const currentDetail = {
    ...summary,
    baseAmountMinor: 150000,
    scope: null,
    conversationId,
    previousVersion: 2,
    revisionReason: "Updated package for the larger guest list",
    supersededAt: null,
    items: [],
  };
  assert.deepEqual(await call(currentPath, 200, secondAdmin), currentDetail);
  assert.deepEqual(
    await call(currentPath, 200, secondAdmin, undefined, second.slug, edge),
    currentDetail,
  );
  assert.deepEqual(
    await call(`${quotePath}/${replaced.id}`, 200, secondAdmin),
    {
      ...list.quotations[1],
      baseAmountMinor: 100000,
      scope: null,
      conversationId,
      previousVersion: null,
      revisionReason: null,
      supersededAt: replacementSent.toISOString(),
      items: [
        {
          id: deduction.id,
          direction: deduction.direction,
          description: deduction.description,
          amountMinor: deduction.amountMinor,
        },
      ],
    },
  );
  assert.deepEqual(
    await call(`${quotePath}/${quotation.id}`, 200, secondAdmin),
    {
      ...legacy,
      baseAmountMinor: 100000,
      scope: null,
      conversationId,
      previousVersion: null,
      revisionReason: null,
      supersededAt: null,
      items: [],
    },
  );
  await call(currentPath, 401);
  await call(currentPath, 403, customer, undefined, second.slug);
  await call(currentPath, 403, firstAdmin, undefined, second.slug);
  await call(currentPath, 404, firstAdmin, undefined, first.slug, edge);
  await call(`${quotePath}/${randomUUID()}`, 404, secondAdmin);
  await call(`${quotePath}/invalid`, 400, secondAdmin);
  const schedulePath = `${organizerPath}/schedule?month=2099-03-01`;
  const { eventDays } = await call(schedulePath, 200, secondAdmin);
  assert.equal(eventDays[0].id, eventDay.id);
  assert.equal(eventDays[0].day, requestedDate);
  assert.deepEqual((await call(schedulePath, 200, firstAdmin)).eventDays, []);

  const secondReceipt = await call(
    `/organizers/${first.id}/inquiries`,
    201,
    customer,
    {
      ...input,
      submissionKey: randomUUID(),
      venueMode: undefined,
      venueId: undefined,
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
      requestedDays: [{ date: "2099-04-18" }],
      timeZone: "Asia/Manila",
    },
  );
  const general = await db
    .insertInto("conversations")
    .values({ organizer_id: organizer.id, customer_id: restricted.id })
    .returning("id")
    .executeTakeFirstOrThrow();
  const offline = await db
    .insertInto("booking_requests")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      out_of_range: false,
      preferred_date: "2099-03-18",
      time_zone: "Asia/Manila",
      phone_number: "09171234567",
      reference: "INQ-OFFLINE",
      event_type: "Birthday lunch",
      contact_name: "Mara Cruz",
      status: "under_review",
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("conversations")
    .values({
      organizer_id: organizer.id,
      customer_id: customer.id,
      ai_handoff: { visibility: "customer_only" },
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
      (row: { inquiryId: string | null; conversationId: string | null }) =>
        row.inquiryId === offline.id && row.conversationId === null,
    ),
  );
  assert.ok(
    inbox.items.some(
      (row: { conversationId: string; attention: unknown }) =>
        row.conversationId === general.id && row.attention === null,
    ),
  );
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
