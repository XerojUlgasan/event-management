import { submittedInquiry } from "./helpers/submitted-inquiry.js";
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
  assert.equal(desk.bookingRequest.requestedDays[0].operationalSchedule, null);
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
    .insertInto("event_days")
    .values({
      booking_request_id: inquiryId,
      status: "scheduled",
      requested_event_day_id: requested[0].id,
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
  const { eventDays } = await call(schedulePath, 200, secondAdmin);
  assert.equal(eventDays.length, 1);
  assert.equal(eventDays[0].contactName, input.contactName);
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
  assert.deepEqual(first.scope.dates, ["2099-07-05"]);
  assert.equal(first.totalAmountMinor, 1_500_000);

  const workflow = await call(`${desk}/workflow`, 200, admin);
  const scope = { guestCount: 30, eventDate: null, venue: input.venueDetails };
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
  assert.equal(current.resolvedDetails.eventDate, null);
  assert.equal(current.resolvedDetails.budget, input.budget);
  assert.equal(current.exceedsGuestCapacity, true);
  assert.deepEqual(
    (await call(customerPath, 200, customer)).bookingRequest,
    current,
  );
  const revised = await issue();
  assert.equal(revised.previousQuotationId, first.id);
  assert.equal(revised.scope.guestCount, 30);
  assert.deepEqual(revised.scope.dates, []);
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
