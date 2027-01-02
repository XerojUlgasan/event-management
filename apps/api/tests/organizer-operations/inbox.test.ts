import { insertVenueFixture } from "../helpers/catalog-versions.js";
import {
  overviewAttentionSchema,
  organizerWeekSchema,
} from "@event-management/contracts/organizer-overview";
import { recordSubmissionAudit } from "../helpers/submitted-inquiry.js";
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

const { account, call } = createOrganizerOperationsHelpers(() => ({
  db,
  pool,
  app,
}));

before(async () => {
  context = await createApiTestContext();
  ({ db, pool } = context);
  ({ app } = await import("../../src/app.js"));
  ({ app: edge } = await import("../../src/edge/server.js"));
});

after(async () => {
  await context?.cleanup();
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
