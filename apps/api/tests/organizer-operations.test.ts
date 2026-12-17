import {
  recordSubmissionAudit,
  submittedInquiry,
} from "./helpers/submitted-inquiry.js";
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
  assert.deepEqual(
    booking.inquiry_details,
    submittedInquiry({
      contact: { name: input.contactName, phoneNumber: input.phoneNumber },
      notes: input.notes,
      venueMode: "catalog",
      venue: { id: venue.id, name: venueName },
    }),
  );
  assert.deepEqual(booking.agreed_details, {});
  const requested = await db
    .selectFrom("event_days")
    .select(["id", "status", "starts_at", "ends_at"])
    .where("booking_request_id", "=", inquiryId)
    .execute();
  assert.equal(requested.length, 1);
  assert.equal(requested[0].status, "requested");
  assert.equal(requested[0].starts_at, null);
  assert.equal(requested[0].ends_at, null);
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
  assert.deepEqual(desk.bookingRequest.inquiryDetails, booking.inquiry_details);
  assert.deepEqual(desk.bookingRequest.agreedDetails, {});
  assert.equal(desk.bookingRequest.requestedDayCount, 1);
  assert.equal(desk.bookingRequest.requestedDays[0].date, requestedDate);
  assert.equal(desk.bookingRequest.eventDays[0].status, "requested");
  assert.equal(desk.bookingRequest.durationHours, null);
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
  const { eventDays } = await call(schedulePath, 200, secondAdmin);
  assert.equal(eventDays.length, 1);
  assert.equal(eventDays[0].contactName, input.contactName);
  assert.equal(eventDays[0].id, eventDay.id);
  assert.equal(eventDays[0].day, requestedDate);
  assert.equal(eventDays[0].canPrepare, true);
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
      inquiry_details: JSON.stringify(
        submittedInquiry({
          contact: { name: "Mara Cruz", phoneNumber: "09171234567" },
        }),
      ),
      reference: "INQ-OFFLINE",
      event_type: "Birthday lunch",
      status: "under_review",
      submitted_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days")
    .values({
      booking_request_id: offline.id,
      day: "2099-03-18",
      status: "requested",
    })
    .execute();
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

test("storefront retries keep service notes and original dates while quotes freeze agreed details", async () => {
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
  const [admin, otherAdmin, customer] = await Promise.all([
    account("admin", studio.id),
    account("admin", other.id),
    account("customer"),
  ]);
  const pkg = await db
    .insertInto("packages")
    .values({
      organizer_id: studio.id,
      name: "Cove reception",
      slug: "cove-reception",
      max_guests: 25,
      price: 15000,
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const [service, foreign] = await db
    .insertInto("services")
    .values(
      [studio, other].map(({ id }) => ({
        organizer_id: id,
        name: "Acoustic music",
        slug: "acoustic-music",
        description: "A live acoustic set",
        hourly_rate_pesos: 1200,
        published_at: new Date(),
      })),
    )
    .returning(["id", "name"])
    .execute();

  const path = `/organizers/${studio.id}/inquiries`;
  const input = {
    submissionKey: randomUUID(),
    eventType: "Reception",
    packageId: pkg.id,
    requestedDays: [{ date: "2099-07-05" }],
    timeZone: "Asia/Manila",
    guestCount: 22,
    contactName: "Pat Flores",
    phoneNumber: "09123456789",
    venueMode: "outside",
    venueDetails: "The garden",
    notes: "Keep the ramp clear",
    budget: "PHP 30000",
    services: [
      { serviceId: service.id, requestedHours: 3, notes: "After dinner" },
      {
        customName: "Live captions",
        requestedHours: 2,
        notes: "For the speeches",
      },
    ],
  };
  await call(path, 404, customer, {
    ...input,
    services: [{ serviceId: foreign.id }],
  });
  await call(path, 400, customer, {
    ...input,
    services: [input.services[1], input.services[1]],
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
  assert.equal(original.exceedsGuestCapacity, false);
  assert.equal(original.inquiryDetails.guestCount, 22);
  assert.equal(original.inquiryDetails.notes, input.notes);
  assert.equal(original.inquiryDetails.budget, input.budget);
  assert.equal(original.inquiryDetails.venuePreference, input.venueDetails);
  assert.equal("services" in original.inquiryDetails, false);
  assert.equal(original.requestedServices.length, 2);
  const rows = (
    await pool.query(
      `SELECT id, service_id, service_name, requested_hours::int AS hours, notes, added_by, offer, organizer_id
     FROM event_services WHERE booking_request_id = $1 ORDER BY service_name`,
      [id],
    )
  ).rows;
  assert.equal(rows.length, 2);

  for (const [index, row] of rows.entries()) {
    const selection = input.services[index];
    assert.equal(row.organizer_id, studio.id);
    assert.equal(row.added_by, "customer");
    assert.equal(row.offer, null);
    assert.equal(row.service_id, selection.serviceId ?? null);
    assert.equal(row.service_name, selection.customName ?? service.name);
    assert.equal(row.notes, selection.notes);
    assert.equal(row.hours, selection.requestedHours);

    const item = original.requestedServices.find(
      (entry: { id: string }) => entry.id === row.id,
    );

    assert.equal(item.notes, row.notes);
    assert.equal(item.name, row.service_name);
    assert.equal(item.hours, row.hours);
  }

  const prepare = async () =>
    (await call(`${desk}/quotations/prepare`, 200, admin)).preparation;

  const issue = async () => {
    const current = await prepare();
    const { quotation } = await call(`${desk}/quotations/send`, 200, admin, {
      requestId: randomUUID(),
      expectedBookingUpdatedAt: current.expectedBookingUpdatedAt,
      expectedPackageUpdatedAt: current.expectedPackageUpdatedAt,
      expectedScopeRevision: current.expectedScopeRevision,
      expectedPricingRevision: current.expectedPricingRevision,
      expectedDraftRevision: null,
      packageId: current.packageId,
      currentOffer: current.currentOffer,
      revisionReason: current.currentOffer
        ? "Revised headcount and date"
        : null,
      items: [],
    });
    assert.deepEqual(quotation.scope, current.scope);

    return quotation;
  };

  const first = await issue();
  assert.equal(first.scope.guestCount, 22);
  assert.deepEqual(
    first.scope.days.map((day: { date: string }) => day.date),
    ["2099-07-05"],
  );
  assert.equal(first.totalAmountMinor, 1_500_000);

  const workflow = await call(`${desk}/workflow`, 200, admin);
  const scope = { guestCount: 30 };
  const agreement = {
    requestId: randomUUID(),
    expectedRevision: workflow.revision,
    expectedBookingRevision: workflow.bookingRevision,
    action: { kind: "record_agreement", scope },
  };
  await call(`${desk}/workflow`, 404, otherAdmin, agreement);
  const beforeAgreement = (await call(customerPath, 200, customer))
    .bookingRequest;
  const customerThread = `/messages/conversations/${receipt.conversationId}`;
  const beforeMessages = (await call(customerThread, 200, customer)).messages;
  await pool.query(`
    CREATE FUNCTION reject_test_milestone() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'milestone unavailable'; END $$;
    CREATE TRIGGER reject_test_milestone BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.inquiry_milestone IS NOT NULL) EXECUTE FUNCTION reject_test_milestone();
  `);

  try {
    await call(`${desk}/workflow`, 500, admin, agreement);
    assert.deepEqual(
      (await call(customerPath, 200, customer)).bookingRequest,
      beforeAgreement,
    );
    assert.deepEqual(
      (await call(customerThread, 200, customer)).messages,
      beforeMessages,
    );
    assert.deepEqual(await call(`${desk}/workflow`, 200, admin), workflow);
  } finally {
    await pool.query(
      "DROP TRIGGER reject_test_milestone ON messages; DROP FUNCTION reject_test_milestone()",
    );
  }

  await call(`${desk}/workflow`, 200, admin, agreement);
  await call(`${desk}/workflow`, 409, admin, {
    ...agreement,
    requestId: randomUUID(),
  });
  const current = (await call(desk, 200, admin)).bookingRequest;
  assert.deepEqual(current.inquiryDetails, original.inquiryDetails);
  assert.deepEqual(current.requestedDays, original.requestedDays);
  assert.deepEqual(current.requestedServices, original.requestedServices);
  assert.deepEqual(current.agreedDetails, scope);
  assert.equal(current.resolvedDetails.guestCount, 30);
  assert.equal(current.eventDays[0].date, "2099-07-05");
  assert.equal(current.resolvedDetails.budget, input.budget);
  assert.equal(current.exceedsGuestCapacity, true);
  assert.deepEqual(
    (await call(customerPath, 200, customer)).bookingRequest,
    current,
  );
  const revised = await issue();
  assert.equal(revised.previousQuotationId, first.id);
  assert.equal(revised.scope.guestCount, 30);
  assert.deepEqual(
    revised.scope.days.map((day: { date: string }) => day.date),
    ["2099-07-05"],
  );
  const stored = (
    await pool.query(
      `SELECT b.inquiry_details, b.agreed_details, q.event_scope,
       (SELECT array_agg(status) FROM event_days WHERE booking_request_id = b.id) AS days
     FROM booking_requests b JOIN quotations q ON q.booking_request_id = b.id
     WHERE b.id = $1 AND q.id = $2`,
      [id, first.id],
    )
  ).rows;
  assert.deepEqual(stored, [
    {
      inquiry_details: original.inquiryDetails,
      agreed_details: scope,
      event_scope: first.scope,
      days: ["requested"],
    },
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
    inquiry_details: JSON.stringify(submittedInquiry()),
  };
  const [booking, legacy, unconfirmed, foreign, draft] = await db
    .insertInto("booking_requests")
    .values([
      { ...fixture, reference: "PREP-CONFIRMED", submission_key: randomUUID() },
      { ...fixture, reference: "PREP-LEGACY", status: "accepted" },
      { ...fixture, reference: "PREP-UNCONFIRMED" },
      {
        ...fixture,
        reference: "PREP-OTHER",
        organizer_id: other.id,
        status: "accepted",
      },
      {
        ...fixture,
        reference: "PREP-DRAFT",
        submitted_at: null,
        status: "accepted",
      },
    ])
    .returning("id")
    .execute();
  const pkg = await db
    .insertInto("packages")
    .values({
      organizer_id: organizer.id,
      name: "Preparation Package",
      slug: "preparation-package",
      max_guests: 50,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const quote = await db
    .insertInto("quotations")
    .values({
      booking_request_id: booking.id,
      offered_package_id: pkg.id,
      version: 1,
      base_amount_minor: 100_000,
      total_amount_minor: 100_000,
      created_by: owner.id,
      status: "sent",
      sent_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("inquiry_event_briefs")
    .values({
      booking_request_id: booking.id,
      organizer_id: organizer.id,
      quotation_id: quote.id,
      confirmed_by: owner.id,
      rule_snapshot: JSON.stringify({
        authority: "owner",
        evidencePrompt: "Agreement reference",
        revision: randomUUID(),
      }),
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
    "allows both eligibility paths, denies other workspaces and inquiry-only members",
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
      assert.deepEqual(initial.days, []);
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
    "keeps undated tasks last and saves task changes and automatic receipts without scheduled days",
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
      assert.deepEqual(list.days, []);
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
      const eventDay = (
        bookingId: string,
        date: string,
        status = "scheduled",
      ) => ({
        booking_request_id: bookingId,
        day: date,
        status,
        starts_at: status === "requested" ? null : `${date}T02:00:00.000Z`,
        ends_at: status === "requested" ? null : `${date}T05:00:00.000Z`,
      });

      const [
        second,
        first,
        cancelled,
        requested,
        foreignDay,
        unconfirmedDay,
        legacyDay,
      ] = await db
        .insertInto("event_days")
        .values([
          eventDay(booking.id, "2000-03-02"),
          eventDay(booking.id, "2000-03-01"),
          eventDay(booking.id, "2000-03-03", "cancelled"),
          eventDay(booking.id, "2000-03-04", "requested"),
          eventDay(foreign.id, "2000-03-01"),
          eventDay(unconfirmed.id, "2000-03-05"),
          eventDay(legacy.id, "2000-03-06"),
        ])
        .returning("id")
        .execute();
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
          [unconfirmedDay.id, false],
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
        .selectFrom("quotations")
        .selectAll()
        .where("id", "=", quote.id)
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
          .selectFrom("quotations")
          .selectAll()
          .where("id", "=", quote.id)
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
            day: "2000-03-07",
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

test("confirmation isolates each day, rejects pending and stale offers, and preserves retries", async () => {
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
  const pkg = await db
    .insertInto("packages")
    .values({
      organizer_id: organizer.id,
      name: "Daily package",
      slug: `daily-${randomUUID()}`,
      max_guests: 100,
      price: 1000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const days = await db
    .insertInto("event_days")
    .values([
      {
        booking_request_id: booking.id,
        event_date: new Date("2099-03-06T00:00:00Z"),
        starts_at: new Date("2099-03-06T15:00:00Z"),
        ends_at: new Date("2099-03-06T18:00:00Z"),
      },
      {
        booking_request_id: booking.id,
        event_date: new Date("2099-03-07T00:00:00Z"),
        starts_at: new Date("2099-03-07T02:00:00Z"),
        ends_at: new Date("2099-03-07T05:00:00Z"),
      },
    ])
    .returning("id")
    .execute();
  for (const day of days)
    await db
      .insertInto("event_days_package")
      .values({
        event_day_id: day.id,
        package_id: pkg.id,
        added_by: "customer",
        notes: null,
      })
      .execute();
  const quotes = [];
  for (const day of days) {
    const quote = await db
      .insertInto("event_days_quotations")
      .values({
        event_day_id: day.id,
        version: 1,
        created_by: manager.id,
        previous_quotation_id: null,
        revision_reason: null,
        terms: null,
        sent_at: null,
        superseded_at: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .updateTable("event_days_quotations")
      .set({ status: "sent", sent_at: new Date() })
      .where("id", "=", quote.id)
      .execute();
    quotes.push(quote);
  }
  const workflowPath = `/organizer-operations/inquiries/${booking.id}/workflow`;
  for (const day of days) {
    const workflow = await call(workflowPath, 200, manager);
    await call(workflowPath, 200, manager, {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: {
        kind: "record_check",
        eventDayId: day.id,
        group: "date_and_crew",
        status: "works",
        note: null,
      },
    });
  }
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
  await call(`${path}?eventDayId=${days[0]!.id}`, 404, outsider);
  const ready = await call(`${path}?eventDayId=${days[0]!.id}`, 200, manager);
  const pending = await call(`${path}?eventDayId=${days[1]!.id}`, 200, manager);
  assert.equal(ready.canConfirm, true);
  assert.equal(pending.canConfirm, false);
  assert.ok(
    pending.blockers.some(
      (blocker: { kind: string }) => blocker.kind === "review",
    ),
  );
  await call(path, 409, manager, {
    eventDayId: days[0]!.id,
    quotationId: quotes[1]!.id,
  });
  await call(path, 409, manager, {
    eventDayId: days[1]!.id,
    quotationId: quotes[1]!.id,
  });
  const [first, retry] = await Promise.all([
    call(path, 200, manager, {
      eventDayId: days[0]!.id,
      quotationId: quotes[0]!.id,
    }),
    call(path, 200, manager, {
      eventDayId: days[0]!.id,
      quotationId: quotes[0]!.id,
    }),
  ]);
  assert.equal(first.brief.quotation.id, quotes[0]!.id);
  assert.equal(retry.brief.quotation.id, quotes[0]!.id);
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
    "requested",
  );
  const briefs = await db
    .selectFrom("inquiry_event_briefs")
    .select(["event_day_id", "quotation_id"])
    .where("booking_request_id", "=", booking.id)
    .execute();
  assert.deepEqual(briefs, [
    { event_day_id: days[0]!.id, quotation_id: quotes[0]!.id },
  ]);
  const preparationPath = `/organizer-operations/inquiries/${booking.id}/preparation`;
  const preparation = await call(preparationPath, 200, manager);
  assert.deepEqual(
    preparation.days.map((day: { id: string }) => day.id),
    [days[0]!.id],
  );
  await call(preparationPath, 404, outsider);
  await call(
    `${preparationPath}/days/${days[1]!.id}/staff-link`,
    404,
    manager,
    { action: "create" },
  );
  const agenda = await call(
    `/organizer-operations/schedule?month=2099-03-01`,
    200,
    manager,
  );
  assert.ok(
    agenda.eventDays.some((day: { id: string }) => day.id === days[0]!.id),
  );
  assert.ok(
    !agenda.eventDays.some((day: { id: string }) => day.id === days[1]!.id),
  );
  await db
    .updateTable("packages")
    .set({ name: "Renamed package" })
    .where("id", "=", pkg.id)
    .execute();
  const workflow = await call(workflowPath, 200, manager);
  const confirmedDay = workflow.days.find(
    (day: { id: string }) => day.id === days[0]!.id,
  );
  assert.equal(confirmedDay.packageName, "Daily package");
  assert.equal(
    workflow.days.find((day: { id: string }) => day.id === days[1]!.id)
      .packageName,
    "Renamed package",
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
      checks: { date_and_crew: { status: "works", note: null } },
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
