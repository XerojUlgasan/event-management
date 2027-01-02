import {
  insertVenueFixture,
  insertPackageFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Pool } from "pg";
import { createApiTestContext } from "../helpers/api-test-context.js";
import { createOrganizerOperationsHelpers } from "../helpers/organizer-operations.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";

let app: typeof import("../../src/app.js").app;
let edge: typeof import("../../src/edge/server.js").app;
let db: typeof import("../../src/db/client.js").db;
let pool: Pool;
let context: Awaited<ReturnType<typeof createApiTestContext>> | undefined;

const { account, call, historicalDraft, deliverHistoricalQuote } =
  createOrganizerOperationsHelpers(() => ({ db, pool, app }));

before(async () => {
  context = await createApiTestContext();
  ({ db, pool } = context);
  ({ app } = await import("../../src/app.js"));
  ({ app: edge } = await import("../../src/edge/server.js"));
});

after(async () => {
  await context?.cleanup();
});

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
      checkoutEndsAt: null,
      canResume: false,
      venueUnavailableMinor: 0,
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
