import {
  prepareLegacyOrganizer,
  grantLegacyAdmin,
} from "./helpers/legacy-admin-fixture.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { testOrganizerId } from "./helpers/test-organizer.js";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { bookingDay } from "./ai/booking-fixtures.js";
import { type BookingDraftPatch } from "@event-management/contracts/booking-draft";
import { sql } from "kysely";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";

import { resolveBookingDraft } from "../src/services/booking-requests/resolve-booking-draft.js";
import { Pool } from "pg";
import { startToolCallData } from "../src/data/ai/start-tool-call.js";
import { finishToolCallData } from "../src/data/ai/finish-tool-call.js";
import {
  readBookingDraftData,
  type BookingDraftScope,
} from "../src/data/messages/booking-draft-guard.js";
import { reviewBookingDraftData } from "../src/data/messages/booking-draft-review.js";
import {
  discardBookingDraftData,
  updateBookingDraftData,
} from "../src/data/messages/booking-draft-update.js";
import { submitReviewedBookingRequestService } from "../src/services/booking-requests/submit-reviewed-booking-request.js";
import { createBookingDraftTools } from "../src/services/ai/tools/booking-draft.js";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const liveGatewayKey = process.env.AI_GATEWAY_API_KEY;

const database = `em_review_test_${randomUUID().replaceAll("-", "")}`;

const duo = randomUUID();

const hall = randomUUID();

const requestedDates = ["2099-07-11", "2099-07-13"];

const fields = {
  eventType: "Anniversary",
  upsertDays: [
    {
      date: requestedDates[0],
      guestCount: 75,
      services: [{ serviceId: duo, requestedHours: 2 }],
    },
    { date: requestedDates[1], guestCount: 45, venueId: hall },
  ],
  timeZone: "Asia/Manila",
  contactName: "Test Customer",
  phoneNumber: "09123456789",
  specialRequests: "Quiet room",
} satisfies BookingDraftPatch;

type Actor = { id: string; cookie: string };

let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let adminPool: Pool;
let pool: Pool;
let admin: Actor;
let secondAdmin: Actor;
let other: Actor;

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
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const migration of (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()) {
    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );
  }

  await prepareLegacyOrganizer(pool);
  await pool.query(
    "insert into services (id,organizer_id,slug,name,description) values ($1,$2,'duo','Acoustic duo','Live music')",
    [duo, testOrganizerId],
  );
  await pool.query(
    "insert into venues (id,organizer_id,slug,name,published_at) values ($1,$2,'hall','Test hall',now())",
    [hall, testOrganizerId],
  );
  setTestConfig({ AI_GATEWAY_API_KEY: undefined });
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  admin = await session("admin");
  secondAdmin = await session("admin");
  other = await session("customer");
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (adminPool) {
    await adminPool.query(`DROP DATABASE IF EXISTS "${database}"`);
    await adminPool.end();
  }
});

async function session(
  role: "customer" | "admin" | "super_admin",
): Promise<Actor> {
  const token = randomUUID();
  const { id } = await db
    .insertInto("users")
    .values({
      email: `${randomUUID()}@example.test`,
      role,
      password_hash: "unused",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: id,
      token_hash: hashSessionToken(token),
      expires_at: new Date(Date.now() + 3600000),
    })
    .execute();

  if (role === "admin") await grantLegacyAdmin(pool, id);

  return { id, cookie: `em_session=${token}` };
}

async function thread(customerId: string | null, guestIdentityId?: string) {
  return db
    .insertInto("conversations")
    .values({
      organizer_id: testOrganizerId,
      customer_id: customerId,
      guest_identity_id: guestIdentityId ?? null,
    })
    .returning(["id", "ai_version"])
    .executeTakeFirstOrThrow();
}

async function beginTurn(
  conversationId: string,
  customerId: string | null,
  body: string,
  guestIdentityId?: string,
) {
  const { id } = await db
    .insertInto("messages")
    .values({
      conversation_id: conversationId,
      sender_role: "customer",
      sender_id: customerId,
      guest_origin: !!guestIdentityId,
      body,
      created_at: sql<Date>`clock_timestamp()`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const conversation = await db
    .selectFrom("conversations")
    .select("ai_version")
    .where("id", "=", conversationId)
    .executeTakeFirstOrThrow();
  const draft = await readBookingDraftData(db, conversationId);

  return {
    conversationId,
    customerId,
    guestIdentityId,
    customerMessageId: id,
    aiVersion: conversation.ai_version,
    expectedRevision: draft?.revision ?? null,
  } satisfies BookingDraftScope;
}

async function toolCall(
  scope: BookingDraftScope,
  toolName: string,
  turnId = randomUUID(),
) {
  const { id } = await startToolCallData(db, {
    turnId,
    toolCallId: randomUUID(),
    customerMessageId: scope.customerMessageId,
    toolName,
    input: {},
  });

  return { db, scope, callId: id, turnId };
}

async function saveDraft(
  scope: BookingDraftScope,
  patch: BookingDraftPatch,
  turnId = randomUUID(),
) {
  const result = await updateBookingDraftData({
    ...(await toolCall(scope, "updateBookingDraft", turnId)),
    patch,
  });

  assert.ok(result.status === "updated" || result.status === "unchanged");
  scope.expectedRevision = result.revision;
}

async function review(scope: BookingDraftScope, turnId = randomUUID()) {
  const result = await reviewBookingDraftData(
    await toolCall(scope, "reviewBookingDraft", turnId),
  );

  assert.equal(result.status, "review_ready");

  if (result.status !== "review_ready") throw new Error("Review unavailable");

  return result.message;
}

async function confirm(
  scope: BookingDraftScope,
  reviewMessageId: string | null,
  intent: "submit" | "continue" | null = "submit",
) {
  const turnId = randomUUID();
  const draft = await readBookingDraftData(db, scope.conversationId);
  let consentAttemptId: string | null = null;

  if (draft && reviewMessageId && intent) {
    const attempt = await startToolCallData(db, {
      turnId,
      toolCallId: randomUUID(),
      customerMessageId: scope.customerMessageId,
      toolName: "assessBookingConsent",
      input: {
        reviewMessageId,
        bookingId: draft.id,
        revision: draft.revision,
        aiVersion: scope.aiVersion,
      },
    });
    await finishToolCallData(db, {
      id: attempt.id,
      status: "succeeded",
      output:
        intent === "submit"
          ? { intent, receiptCopy: { style: "en" } }
          : { intent },
    });
    consentAttemptId = attempt.id;
  }

  return submitReviewedBookingRequestService({
    ...(await toolCall(scope, "submitBookingRequest", turnId)),
    reviewMessageId,
    consentAttemptId,
  });
}

async function reviewedDraft(payload: BookingDraftPatch = fields) {
  const customer = await session("customer");
  const conversation = await thread(customer.id);
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Review my request.",
  );
  const turnId = randomUUID();
  await saveDraft(scope, payload, turnId);
  const draft = await linkedBooking(conversation.id);
  const summary = await review(scope, turnId);

  return { customer, conversation, draft, summary };
}

async function call(
  path: string,
  actor?: Actor,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  return app.request(`/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(actor ? { Cookie: actor.cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number) {
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

function linkedBooking(conversationId: string) {
  return db
    .selectFrom("booking_requests")
    .selectAll()
    .where(
      "id",
      "=",
      db
        .selectFrom("conversations")
        .select("booking_request_id")
        .where("id", "=", conversationId),
    )
    .executeTakeFirstOrThrow();
}

function serviceRows(id: string) {
  return db
    .selectFrom("event_days_services as s")
    .innerJoin("event_days as d", "d.id", "s.event_day_id")
    .innerJoin("services as c", "c.id", "s.service_id")
    .select([
      "s.id",
      "s.service_id",
      "c.name as service_name",
      "s.requested_hours",
      "s.notes",
      "s.added_by",
      "s.event_day_id",
    ])
    .where("d.booking_request_id", "=", id)
    .orderBy("d.event_date")
    .orderBy("s.id")
    .execute();
}

function bookingDetails(row: Awaited<ReturnType<typeof linkedBooking>>) {
  return inquiryDetailsSchema.parse({
    contact: { name: row.contact_name, phoneNumber: row.phone_number },
    notes: row.notes,
    budget: row.budget,
  });
}

function dayRows(id: string) {
  return db
    .selectFrom("event_days")
    .select([
      "id",
      sql<string>`event_date::text`.as("date"),
      "status",
      "starts_at",
      "ends_at",
    ])
    .where("booking_request_id", "=", id)
    .orderBy("event_date")
    .execute();
}

function statusHistory(bookingId: string) {
  return db
    .selectFrom("booking_request_status_history")
    .select(["status", "changed_by"])
    .where("booking_request_id", "=", bookingId)
    .execute();
}

function notifications(bookingId: string) {
  return db
    .selectFrom("notifications")
    .select(["type", "recipient_user_id"])
    .where("source_event_id", "=", bookingId)
    .execute();
}

const form = {
  eventType: fields.eventType,
  requestedDays: requestedDates.map((date) => ({ date, venueId: hall })),
  timeZone: fields.timeZone,
  contactName: "Form customer",
  phoneNumber: fields.phoneNumber,
  submissionKey: randomUUID(),
};

test("a partial request stays private, then an assessed chat confirmation promotes the same row", async () => {
  const customer = await session("customer");
  const conversation = await thread(customer.id);
  const firstTurn = await beginTurn(
    conversation.id,
    customer.id,
    "I need an event.",
  );
  await saveDraft(firstTurn, { eventType: fields.eventType });
  const partial = await linkedBooking(conversation.id);
  assert.equal(partial.event_type, fields.eventType);
  assert.equal(partial.customer_id, customer.id);
  assert.deepEqual(await dayRows(partial.id), []);
  assert.equal(partial.contact_name, null);
  assert.equal(partial.submitted_at, null);
  assert.deepEqual(await statusHistory(partial.id), []);
  assert.deepEqual(await notifications(partial.id), []);

  for (const [prefix, actor] of [
    ["", customer],
    ["/admin", admin],
  ] as const)
    await read(
      await call(`${prefix}/booking-requests/${partial.id}`, actor),
      404,
    );

  const detail = await read(
    await call(`/messages/conversations/${conversation.id}`, customer),
    200,
  );
  assert.equal(detail.conversation.bookingRequestId, null);
  const mine = await read(await call("/booking-requests/mine", customer), 200);
  assert.deepEqual(mine.bookingRequests, []);

  const complete = await beginTurn(
    conversation.id,
    customer.id,
    "These are the rest of the details.",
  );
  const turnId = randomUUID();
  const longNotes = `Quiet room. ${"a".repeat(3950)} Blue decor at the end.`;

  await saveDraft(
    complete,
    {
      ...fields,
      specialRequests: longNotes,
      budget: "PHP 45,000",
    },
    turnId,
  );
  const summary = await review(complete, turnId);
  const beforeServices = await serviceRows(partial.id);
  const beforeDays = await dayRows(partial.id);
  assert.equal(beforeServices.length, 1);
  assert.deepEqual(
    beforeDays.map(({ date }) => date),
    requestedDates,
  );

  for (const value of [
    "Test Customer",
    "09123456789",
    "2099",
    "Asia/Manila",
    "PHP 45,000",
    "Acoustic duo",
    "2 hours",
    "Blue decor at the end",
    "Should I send this request to Test Organizer for review?",
  ])
    assert.ok(summary.body.includes(value), `Summary is missing ${value}`);

  const evidence = await db
    .selectFrom("ai_tool_calls")
    .select("output")
    .where("assistant_message_id", "=", summary.id)
    .where("tool_name", "=", "reviewBookingDraft")
    .executeTakeFirstOrThrow();
  assert.deepEqual(Object.keys(evidence.output as object).sort(), [
    "aiVersion",
    "bookingId",
    "catalogFingerprint",
    "revision",
    "status",
  ]);

  const approval = await beginTurn(
    conversation.id,
    customer.id,
    "  OO, ISUMITE! ",
  );
  const result = await confirm(approval, summary.id);
  assert.equal(result.status, "submitted");

  if (result.status !== "submitted") return;

  const submitted = await linkedBooking(conversation.id);
  assert.equal(submitted.id, partial.id);
  assert.equal(submitted.submission_key, partial.submission_key);
  assert.equal(submitted.status, "under_review");
  assert.ok(submitted.submitted_at);
  const details = bookingDetails(submitted);
  assert.equal(details.budget, "PHP 45,000");
  assert.equal(details.notes, longNotes);
  assert.deepEqual(await dayRows(submitted.id), beforeDays);
  assert.deepEqual(await serviceRows(submitted.id), beforeServices);
  assert.deepEqual(beforeServices[0], {
    id: beforeServices[0].id,
    service_id: duo,
    event_day_id: beforeDays[0].id,
    service_name: "Acoustic duo",
    requested_hours: "2",
    notes: null,
    added_by: "customer",
  });
  assert.equal(result.message.reply_to_message_id, approval.customerMessageId);
  assert.match(result.message.body, /submitted/i);
  assert.equal(await readBookingDraftData(db, conversation.id), null);
  assert.deepEqual(await statusHistory(submitted.id), [
    { status: "under_review", changed_by: customer.id },
  ]);
  assert.deepEqual(
    (await notifications(submitted.id))
      .map((notice) => notice.recipient_user_id)
      .sort(),
    [admin.id, secondAdmin.id].sort(),
  );

  for (const [prefix, actor] of [
    ["", customer],
    ["/admin", admin],
  ] as const) {
    const body = await read(
      await call(`${prefix}/booking-requests/${submitted.id}`, actor),
      200,
    );
    assert.deepEqual(body.bookingRequest.inquiryDetails, details);
    const days = body.bookingRequest.eventDays;
    assert.deepEqual(
      days.map((day: { id: string }) => day.id),
      beforeDays.map((day) => day.id),
    );
    assert.equal(days[0].services[0].serviceId, duo);
    assert.equal(days[0].services[0].requestedHours, 2);
    assert.deepEqual(days[1].services, []);
  }
});

test("a customer must supply a specific date before review", async () => {
  const customer = await session("customer");
  const chat = await thread(customer.id);
  const scope = await beginTurn(chat.id, customer.id, "Dates are undecided");
  await saveDraft(scope, { ...fields, upsertDays: [] });
  const result = await reviewBookingDraftData(
    await toolCall(scope, "reviewBookingDraft"),
  );
  assert.equal(result.status, "incomplete");
  assert.ok(
    result.status === "incomplete" &&
      result.missingFields.includes("requestedDays"),
  );
  const draft = await linkedBooking(chat.id);
  assert.equal(draft.submitted_at, null);
  assert.deepEqual(await dayRows(draft.id), []);
});

test("a new day preserves the original day and service identities through review", async () => {
  const customer = await session("customer");
  const chat = await thread(customer.id);
  const scope = await beginTurn(chat.id, customer.id, "Start with one day");
  await saveDraft(scope, { ...fields, upsertDays: [fields.upsertDays[0]] });
  const draft = await linkedBooking(chat.id);
  const [day] = await dayRows(draft.id);
  const [service] = await serviceRows(draft.id);
  const next = await beginTurn(
    chat.id,
    customer.id,
    "Change the hours and add July 13.",
  );
  await saveDraft(next, {
    upsertDays: [
      { eventDayId: day.id, services: [{ serviceId: duo, requestedHours: 4 }] },
      fields.upsertDays[1],
    ],
  });
  const summary = await review(next);
  const approval = await beginTurn(chat.id, customer.id, "Send it");
  assert.equal((await confirm(approval, summary.id)).status, "submitted");
  const days = await dayRows(draft.id);
  assert.deepEqual(
    days.map((d) => d.date),
    requestedDates,
  );
  assert.deepEqual(days[0], day);
  const [updated] = await serviceRows(draft.id);
  assert.equal(updated.id, service.id);
  assert.equal(Number(updated.requested_hours), 4);
});

test("a service-only edit invalidates a previous approval target", async () => {
  const { customer, conversation, summary, draft } = await reviewedDraft();
  const approval = await beginTurn(
    conversation.id,
    customer.id,
    "Change the duo to four hours.",
  );
  await saveDraft(approval, {
    upsertDays: [
      {
        eventDayId: (await dayRows(draft.id))[0].id,
        services: [{ serviceId: duo, requestedHours: 4 }],
      },
    ],
  });
  assert.equal((await confirm(approval, summary.id)).status, "review_changed");
  assert.equal((await linkedBooking(conversation.id)).submitted_at, null);
  assert.equal((await serviceRows(draft.id))[0].requested_hours, "4");
});

test("an unavailable service rejects the whole patch atomically", async () => {
  const { customer, conversation, draft } = await reviewedDraft();
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Add a service and change the contact.",
  );
  const original = await serviceRows(draft.id);
  const unavailable = randomUUID();
  const result = await updateBookingDraftData({
    ...(await toolCall(scope, "updateBookingDraft")),
    patch: {
      contactName: "New contact",
      upsertDays: [
        {
          eventDayId: original[0].event_day_id,
          services: [{ serviceId: unavailable }],
        },
      ],
    },
  });
  assert.equal(result.status, "unchanged");
  assert.deepEqual(result.status === "unchanged" && result.invalidSelections, [
    unavailable,
  ]);
  assert.deepEqual(await serviceRows(draft.id), original);
  assert.equal(
    (await readBookingDraftData(db, conversation.id))?.fields.contactName,
    fields.contactName,
  );
});

test("a slow answer to an earlier message cannot displace the current booking summary", async () => {
  const customer = await session("customer");
  const chat = await thread(customer.id);
  const older = await beginTurn(
    chat.id,
    customer.id,
    "What services are available?",
  );
  const newer = await beginTurn(
    chat.id,
    customer.id,
    "Here are my booking details.",
  );
  await saveDraft(newer, fields);
  const summary = await review(newer);
  const { createAssistantMessageData } =
    await import("../src/data/messages/create-assistant-message.js");
  const late = await createAssistantMessageData(
    db,
    chat.id,
    customer.id,
    "Earlier catalog answer",
    older.aiVersion,
    undefined,
    {
      turnId: randomUUID(),
      customerMessageId: older.customerMessageId,
      suggestedReplies: ["Tell me about the services."],
    },
  );
  assert.equal(late, null);
  const consent = await beginTurn(chat.id, customer.id, "Yes, submit");
  assert.equal((await confirm(consent, summary.id)).status, "submitted");
});

test("a saved review reply cannot submit, and explicit approval after a fresh review gets a receipt with replies", async () => {
  const { conversation, customer, summary } = await reviewedDraft();
  assert.deepEqual(summary.suggested_replies, [
    "I need to correct a detail.",
    "Can you clarify the next step?",
  ]);
  const followup = await beginTurn(
    conversation.id,
    customer.id,
    "I need to correct a detail.",
  );
  assert.equal(
    (await confirm(followup, summary.id)).status,
    "confirmation_required",
  );
  assert.equal((await linkedBooking(conversation.id)).submitted_at, null);

  const fresh = await review(followup);
  const approval = await beginTurn(
    conversation.id,
    customer.id,
    "Yes, send it for review.",
  );
  const result = await confirm(approval, fresh.id);
  assert.equal(result.status, "submitted");

  if (result.status === "submitted")
    assert.deepEqual(result.message.suggested_replies, [
      "How can I update my request?",
    ]);
});

test("a correction, unknown target, ordinary message, or attachment cannot submit", async () => {
  for (const attempt of [
    "correction",
    "unknown",
    "ordinary",
    "attachment",
  ] as const) {
    const { conversation, customer, summary, draft } = await reviewedDraft({
      eventType: fields.eventType,
      upsertDays: fields.upsertDays,
      timeZone: fields.timeZone,
      contactName: fields.contactName,
      phoneNumber: fields.phoneNumber,
    });
    let target = summary.id;

    if (attempt === "ordinary") {
      const ordinary = await db
        .insertInto("messages")
        .values({
          conversation_id: conversation.id,
          sender_role: "assistant",
          body: summary.body,
          created_at: sql<Date>`clock_timestamp()`,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      target = ordinary.id;
    } else if (attempt === "unknown") {
      target = randomUUID();
    }

    const approval = await beginTurn(
      conversation.id,
      customer.id,
      attempt === "correction"
        ? "Yes, submit after changing the date."
        : "Yes, submit",
    );

    if (attempt === "attachment")
      await db
        .insertInto("message_images")
        .values({
          message_id: approval.customerMessageId,
          position: 0,
          storage_key: randomUUID(),
          mime_type: "image/png",
          byte_size: 10,
          content_hash: "a".repeat(64),
        })
        .execute();

    const result = await confirm(
      approval,
      target,
      attempt === "correction" ? "continue" : "submit",
    );
    assert.equal(
      result.status,
      attempt === "correction" || attempt === "attachment"
        ? "confirmation_required"
        : "review_changed",
    );
    assert.deepEqual(await linkedBooking(conversation.id), draft);
    assert.deepEqual(await notifications(draft.id), []);
  }
});

test("changed catalog, draft, AI version, and intervening turns invalidate earlier summaries", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "review-package",
      name: "Event Package",
      max_guests: 100,
      price: 10000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const service = await db
    .insertInto("services")
    .values({
      slug: "review-service",
      name: "Event Service",
      description: "A listed service",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (const change of [
    "package",
    "service",
    "fields",
    "ai",
    "turn",
  ] as const) {
    const initial = await reviewedDraft({
      ...fields,
      upsertDays: [
        {
          date: requestedDates[0],
          venueId: hall,
          ...(change === "package" ? { packageId: pkg.id } : {}),
          ...(change === "service"
            ? { services: [{ serviceId: service.id }] }
            : {}),
        },
      ],
    });
    const { conversation, customer, summary } = initial;

    if (change === "package")
      await db
        .updateTable("packages")
        .set({ price: 10001 })
        .where("id", "=", pkg.id)
        .execute();

    if (change === "service")
      await db
        .updateTable("services")
        .set({ archived_at: new Date() })
        .where("id", "=", service.id)
        .execute();

    if (change === "ai") {
      // Simulate a completed takeover and resume without exposing a private draft to staff.
      await db
        .updateTable("conversations")
        .set({ ai_version: conversation.ai_version + 2 })
        .where("id", "=", conversation.id)
        .execute();
    }

    if (change === "turn")
      await beginTurn(conversation.id, customer.id, "Please hold off.");

    const approval = await beginTurn(
      conversation.id,
      customer.id,
      "Yes, submit",
    );

    if (change === "fields")
      await saveDraft(approval, {
        upsertDays: [
          {
            eventDayId: (await dayRows(initial.draft.id))[0].id,
            guestCount: 82,
          },
        ],
      });

    const before = await linkedBooking(conversation.id);
    const result = await confirm(approval, summary.id);
    assert.equal(result.status, "review_changed", change);
    assert.deepEqual(await linkedBooking(conversation.id), before);
    assert.deepEqual(await notifications(initial.draft.id), []);
  }
});

test("an unavailable package choice preserves the old choice and saves unrelated corrections", async () => {
  const pkg = await db
    .insertInto("packages")
    .values({
      slug: "previous-choice",
      name: "Previous Choice",
      max_guests: 100,
      price: 10000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const { customer, conversation, draft } = await reviewedDraft({
    ...fields,
    upsertDays: [
      { date: requestedDates[0], guestCount: 75, packageId: pkg.id },
    ],
  });
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Change the package and add 30 guests.",
  );
  const eventDayId = (await dayRows(draft.id))[0].id;
  const unavailable = randomUUID();
  const result = await updateBookingDraftData({
    ...(await toolCall(scope, "updateBookingDraft")),
    patch: {
      upsertDays: [{ eventDayId, packageId: unavailable, guestCount: 105 }],
    },
  });
  assert.equal(result.status, "unchanged");
  assert.deepEqual(result.status === "unchanged" && result.invalidSelections, [
    unavailable,
  ]);
  assert.equal(
    (await readBookingDraftData(db, conversation.id))?.fields.requestedDays?.[0]
      .guestCount,
    100,
  );
  const edit = await beginTurn(
    conversation.id,
    customer.id,
    "Just change the attendance",
  );
  await saveDraft(edit, { upsertDays: [{ eventDayId, guestCount: 105 }] });
  const changed = await readBookingDraftData(db, conversation.id);

  const resolved = await db
    .transaction()
    .execute((trx) => resolveBookingDraft(trx, changed!.fields));

  assert.equal(resolved.days[0].selectedPackage?.id, pkg.id);
  assert.equal(resolved.days[0].guestCount, 105);
  assert.match((await review(edit)).body, /100/);
});

test("guest claim transfers the existing row, and requires a new signed-in summary", async () => {
  const token = randomUUID();
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({ token_hash: hashSessionToken(token) })
    .returning("id")
    .executeTakeFirstOrThrow();
  const conversation = await thread(null, guest.id);
  const scope = await beginTurn(
    conversation.id,
    null,
    "These are my event details.",
    guest.id,
  );
  const turnId = randomUUID();
  await saveDraft(scope, fields, turnId);
  const draft = await linkedBooking(conversation.id);
  assert.equal(draft.customer_id, null);
  const anonymousSummary = await review(scope, turnId);
  assert.match(anonymousSummary.body, /Sign in/);
  const guestConsent = await beginTurn(
    conversation.id,
    null,
    "Yes, submit",
    guest.id,
  );
  assert.equal(
    (await confirm(guestConsent, anonymousSummary.id)).status,
    "sign_in_required",
  );

  const customer = await session("customer");
  const claimPath = `/guest/conversations/${conversation.id}/claim`;

  const withGuest = (actor: Actor) => ({
    ...actor,
    cookie: `${actor.cookie}; em_guest=${token}`,
  });

  await read(await call(claimPath, admin, {}), 404);
  await read(await call(claimPath, await session("super_admin"), {}), 403);
  await read(await call(claimPath, customer, {}), 404);
  await read(await call(claimPath, withGuest(customer), {}), 200);
  await read(await call(claimPath, withGuest(customer), {}), 200);
  await read(await call(claimPath, withGuest(other), {}), 404);
  const claimed = await linkedBooking(conversation.id);
  assert.equal(claimed.id, draft.id);
  assert.equal(claimed.customer_id, customer.id);
  assert.equal(claimed.submitted_at, null);
  await assert.rejects(
    confirm(guestConsent, anonymousSummary.id),
    /Draft turn is no longer active/,
  );

  const signedInConsent = await beginTurn(
    conversation.id,
    customer.id,
    "Yes, submit",
  );
  assert.equal(
    (await confirm(signedInConsent, anonymousSummary.id)).status,
    "review_changed",
  );
  const resumed = await beginTurn(conversation.id, customer.id, "Continue.");
  const signedInSummary = await review(resumed);
  const confirmed = await beginTurn(
    conversation.id,
    customer.id,
    "Yes, submit",
  );
  assert.equal(
    (await confirm(confirmed, signedInSummary.id)).status,
    "submitted",
  );
  assert.equal((await linkedBooking(conversation.id)).id, draft.id);
});

test("receipt write failure rolls promotion and side effects back, and the saved turn can retry", async () => {
  const { customer, conversation, summary, draft } = await reviewedDraft();
  const scope = await beginTurn(conversation.id, customer.id, "Yes, submit");
  await pool.query(`CREATE FUNCTION fail_booking_receipt() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'injected submission error'; END $$`);
  await pool.query(`CREATE TRIGGER fail_booking_receipt BEFORE INSERT ON messages
    FOR EACH ROW WHEN (NEW.sender_role = 'assistant') EXECUTE FUNCTION fail_booking_receipt()`);

  try {
    await assert.rejects(
      confirm(scope, summary.id),
      /injected submission error/,
    );
    assert.deepEqual(await linkedBooking(conversation.id), draft);
    assert.deepEqual(await statusHistory(draft.id), []);
    assert.deepEqual(await notifications(draft.id), []);
  } finally {
    await pool.query("DROP TRIGGER fail_booking_receipt ON messages");
    await pool.query("DROP FUNCTION fail_booking_receipt()");
  }

  assert.equal((await confirm(scope, summary.id)).status, "submitted");
  assert.equal((await statusHistory(draft.id)).length, 1);
});

test("duplicate submission and a competing form promote the linked draft at most once", async () => {
  const first = await reviewedDraft();
  const firstApproval = await beginTurn(
    first.conversation.id,
    first.customer.id,
    "Yes, submit",
  );
  const [sent, replay] = await Promise.all([
    confirm(firstApproval, first.summary.id),
    confirm(firstApproval, first.summary.id),
  ]);
  assert.ok(sent.status === "submitted" && replay.status === "submitted");
  assert.equal(sent.message.id, replay.message.id);
  assert.equal((await statusHistory(first.draft.id)).length, 1);
  assert.equal((await notifications(first.draft.id)).length, 2);
  assert.equal((await linkedBooking(first.conversation.id)).id, first.draft.id);

  const second = await reviewedDraft({ ...fields, budget: "PHP 7,000" });
  const secondApproval = await beginTurn(
    second.conversation.id,
    second.customer.id,
    "Yes, submit",
  );
  const [fromChat, fromForm] = await Promise.all([
    confirm(secondApproval, second.summary.id),
    call("/booking-requests", second.customer, {
      ...form,
      conversationId: second.conversation.id,
    }),
  ]);
  const booking = await linkedBooking(second.conversation.id);
  assert.equal(booking.id, second.draft.id);
  assert.ok(booking.submitted_at);
  assert.equal((await statusHistory(booking.id)).length, 1);
  assert.equal((await notifications(booking.id)).length, 2);

  const details = bookingDetails(booking);

  if (fromForm.status === 201) {
    assert.equal(fromChat.status, "review_changed");
    assert.equal(details.budget, null);
    assert.deepEqual(await serviceRows(booking.id), []);
    assert.equal(details.contact.name, form.contactName);
  } else {
    await read(fromForm, 409);
    assert.equal(fromChat.status, "submitted");
    assert.equal(details.budget, "PHP 7,000");
    assert.equal(details.contact.name, fields.contactName);
  }
});

async function organizerDraft() {
  const customer = await session("customer");
  const organizer = await db
    .insertInto("organizers")
    .values({
      name: "Luna Events",
      slug: `luna-${randomUUID()}`,
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const conversation = await db
    .insertInto("conversations")
    .values({
      customer_id: customer.id,
      organizer_id: organizer.id,
      ai_handoff: JSON.stringify({ visibility: "customer_only" }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const service = await db
    .insertInto("services")
    .values({
      organizer_id: organizer.id,
      slug: "lighting",
      name: "Lighting",
      description: "Stage lighting",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const turn = await beginTurn(
    conversation.id,
    customer.id,
    "Review my Luna request.",
  );
  const turnId = randomUUID();
  await saveDraft(
    turn,
    {
      ...fields,
      upsertDays: [
        {
          date: requestedDates[0],
          guestCount: 75,
          setup: "Family garden",
          services: [
            { serviceId: service.id, requestedHours: 4, notes: "Warm white" },
          ],
        },
      ],
    },
    turnId,
  );
  const draft = await readBookingDraftData(db, conversation.id);
  assert.equal(draft?.organizer?.id, organizer.id);
  const storedDraft = await linkedBooking(conversation.id);
  assert.equal(storedDraft.submission_key, draft?.organizer?.submissionKey);
  assert.equal(storedDraft.contact_name, fields.contactName);
  assert.equal(storedDraft.phone_number, fields.phoneNumber);
  assert.equal(storedDraft.notes, fields.specialRequests);
  assert.equal(draft.fields.requestedDays?.[0].setup, "Family garden");
  const summary = await review(turn, turnId);

  return { customer, organizer, conversation, service, draft: draft!, summary };
}

test("a draft submission key never replays an unsent organizer inquiry", async () => {
  const { customer, organizer, conversation, draft } = await organizerDraft();
  const request = await call(
    `/organizers/${organizer.id}/inquiries`,
    customer,
    {
      submissionKey: draft.organizer!.submissionKey,
      requestedDays: form.requestedDays,
      eventType: fields.eventType,
      contactName: fields.contactName,
      phoneNumber: fields.phoneNumber,
      timeZone: fields.timeZone,
    },
  );
  assert.equal(request.status, 409);
  assert.deepEqual(await readBookingDraftData(db, conversation.id), draft);
});

test("organizer approval writes one staff inquiry and replay returns its original receipt", async () => {
  const { customer, organizer, conversation, service, draft, summary } =
    await organizerDraft();
  assert.match(summary.body, /Luna Events/);
  assert.match(summary.body, /2099/);
  assert.match(summary.body, /Lighting.*4 hours.*Warm white/);
  assert.doesNotMatch(summary.body, /AMAC/);

  const approval = await beginTurn(
    conversation.id,
    customer.id,
    "Yes, send it to Luna.",
  );
  const linked = await linkedBooking(conversation.id);
  const originalServices = await serviceRows(linked.id);
  await pool.query(`CREATE FUNCTION fail_luna_receipt() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'injected organizer receipt error'; END $$`);
  await pool.query(`CREATE TRIGGER fail_luna_receipt BEFORE INSERT ON messages
    FOR EACH ROW WHEN (NEW.sender_role = 'assistant') EXECUTE FUNCTION fail_luna_receipt()`);

  try {
    await assert.rejects(
      confirm(approval, summary.id),
      /injected organizer receipt error/,
    );
    assert.deepEqual(await linkedBooking(conversation.id), linked);
    assert.deepEqual(
      await db
        .selectFrom("booking_requests")
        .select("id")
        .where("customer_id", "=", customer.id)
        .where("submitted_at", "is not", null)
        .execute(),
      [],
    );
  } finally {
    await pool.query("DROP TRIGGER fail_luna_receipt ON messages");
    await pool.query("DROP FUNCTION fail_luna_receipt()");
  }

  const [first, retry] = await Promise.all([
    confirm(approval, summary.id),
    confirm(approval, summary.id),
  ]);
  assert.ok(first.status === "submitted" && retry.status === "submitted");
  assert.equal(first.message.id, retry.message.id);

  const bookings = await db
    .selectFrom("booking_requests")
    .select(["id", "notes", "organizer_id", "submission_key", "contact_name"])
    .where("customer_id", "=", customer.id)
    .execute();
  assert.equal(bookings.length, 1);
  const [booking] = bookings;
  assert.equal(booking.organizer_id, organizer.id);
  assert.equal(booking.submission_key, draft.organizer?.submissionKey);
  assert.equal(booking.id, draft.id);
  assert.equal(booking.notes, "Quiet room");
  assert.equal(booking.contact_name, fields.contactName);
  const [day] = await dayRows(booking.id);
  assert.equal(day.id, draft.fields.requestedDays?.[0].eventDayId);
  assert.deepEqual(await serviceRows(booking.id), originalServices);
  assert.deepEqual(
    originalServices.map((s) => [
      s.event_day_id,
      s.service_id,
      s.service_name,
      Number(s.requested_hours),
      s.notes,
    ]),
    [[day.id, service.id, "Lighting", 4, "Warm white"]],
  );
  assert.equal(await readBookingDraftData(db, conversation.id), null);

  const staffThread = await db
    .selectFrom("conversations")
    .selectAll()
    .where("booking_request_id", "=", booking.id)
    .executeTakeFirstOrThrow();
  assert.notEqual(staffThread.id, conversation.id);
  assert.equal(staffThread.organizer_id, organizer.id);
  assert.equal(staffThread.ai_enabled, false);
  assert.notDeepEqual(staffThread.ai_handoff, { visibility: "customer_only" });
  assert.ok(
    first.message.body.includes(`/app/messages?conversation=${staffThread.id}`),
  );
  assert.ok(!first.message.body.includes(booking.id));
  assert.match(first.message.body, /Luna Events/);
  assert.doesNotMatch(first.message.body, /AMAC/);
});

test("an archived organizer listing blocks approval and preserves the editable draft", async () => {
  const { customer, conversation, service, draft, summary } =
    await organizerDraft();
  await db
    .updateTable("services")
    .set({ archived_at: new Date() })
    .where("id", "=", service.id)
    .execute();
  const approval = await beginTurn(
    conversation.id,
    customer.id,
    "Yes, send the inquiry.",
  );
  assert.deepEqual(await confirm(approval, summary.id), {
    status: "listing_unavailable",
    resourceId: service.id,
  });
  assert.deepEqual(await readBookingDraftData(db, conversation.id), draft);
});

test("organizer draft edits preserve the submission key and dated selections", async () => {
  const { customer, conversation, draft } = await organizerDraft();
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Update my budget.",
  );
  await saveDraft(scope, { budget: "PHP 7,000" });

  const updated = await readBookingDraftData(db, conversation.id);
  assert.equal(
    updated?.organizer?.submissionKey,
    draft.organizer?.submissionKey,
  );
  assert.deepEqual(updated?.fields.requestedDays, draft.fields.requestedDays);
  assert.equal(updated?.fields.budget, "PHP 7,000");
  assert.equal(
    (await linkedBooking(conversation.id)).submission_key,
    draft.organizer?.submissionKey,
  );
});

test("form promotion uses the form values and clears discarded draft-only details", async () => {
  const { customer, conversation, draft, summary } = await reviewedDraft({
    ...fields,
    budget: "PHP 7,000",
  });
  const created = await read(
    await call("/booking-requests", customer, {
      ...form,
      conversationId: conversation.id,
    }),
    201,
  );
  assert.equal(created.bookingRequest.id, draft.id);
  assert.deepEqual(
    created.bookingRequest.eventDays.map((d: { date: string }) => d.date),
    requestedDates,
  );
  assert.equal(created.bookingRequest.inquiryDetails.budget, null);
  assert.equal(created.bookingRequest.inquiryDetails.notes, null);
  assert.deepEqual(await serviceRows(draft.id), []);

  const scope = await beginTurn(conversation.id, customer.id, "Yes, submit");
  assert.equal((await confirm(scope, summary.id)).status, "review_changed");
  assert.equal((await statusHistory(draft.id)).length, 1);
});

test("explicit discard unlinks and removes the unsubmitted row, invalidating the old summary", async () => {
  const { customer, conversation, draft, summary } = await reviewedDraft();
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Discard the draft.",
  );
  const discarded = await discardBookingDraftData(
    await toolCall(scope, "updateBookingDraft"),
  );
  assert.equal(discarded.status, "discarded");
  assert.deepEqual(await dayRows(draft.id), []);
  assert.deepEqual(await serviceRows(draft.id), []);
  assert.equal(await readBookingDraftData(db, conversation.id), null);
  assert.equal(
    await db
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", draft.id)
      .executeTakeFirst(),
    undefined,
  );
  const approval = await beginTurn(conversation.id, customer.id, "Yes, submit");
  assert.equal((await confirm(approval, summary.id)).status, "review_changed");
});

test("customer conversation listing can opt into the latest owned booking draft", async () => {
  const customer = await session("customer");
  const anotherCustomer = await session("customer");

  async function createDraft(owner: Actor, eventType: string) {
    const conversation = await thread(owner.id);
    const scope = await beginTurn(
      conversation.id,
      owner.id,
      "I am planning an event.",
    );
    await saveDraft(scope, { eventType });

    return {
      conversation,
      scope,
      booking: await linkedBooking(conversation.id),
    };
  }

  const first = await createDraft(customer, "First event");
  const second = await createDraft(customer, "Second event");
  const submitted = await createDraft(customer, "Submitted event");
  const discarded = await createDraft(customer, "Discarded event");
  const otherDraft = await createDraft(anotherCustomer, "Another customer");

  const tieTime = new Date("2099-01-01T00:00:00.000Z");
  await db
    .updateTable("booking_requests")
    .set({ updated_at: tieTime })
    .where("id", "in", [first.booking.id, second.booking.id])
    .execute();
  await db
    .updateTable("booking_requests")
    .set({ updated_at: new Date("2100-01-01T00:00:00.000Z") })
    .where("id", "=", otherDraft.booking.id)
    .execute();
  await db
    .updateTable("booking_requests")
    .set({
      time_zone: "Asia/Manila",
      contact_name: fields.contactName,
      phone_number: fields.phoneNumber,
      submitted_at: new Date("2099-02-01T00:00:00.000Z"),
      updated_at: new Date("2099-02-01T00:00:00.000Z"),
    })
    .where("id", "=", submitted.booking.id)
    .execute();

  const discardScope = await beginTurn(
    discarded.conversation.id,
    customer.id,
    "Please discard that request.",
  );
  const draft = await readBookingDraftData(db, discarded.conversation.id);
  discardScope.expectedRevision = draft?.revision ?? null;
  const discardedResult = await discardBookingDraftData({
    ...(await toolCall(discardScope, "updateBookingDraft")),
  });
  assert.equal(discardedResult.status, "discarded");

  const regular = await read(
    await call("/messages/conversations", customer),
    200,
  );
  assert.equal("latestBookingDraft" in regular, false);
  assert.equal(
    regular.conversations.find(
      ({ id }: { id: string }) => id === first.conversation.id,
    ).bookingRequestId,
    null,
  );
  const events = await read(
    await call("/booking-requests/mine", customer),
    200,
  );
  assert.deepEqual(
    events.bookingRequests.map(({ id }: { id: string }) => id),
    [submitted.booking.id],
  );

  const withDraft = await read(
    await call("/messages/conversations?includeLatestBookingDraft=1", customer),
    200,
  );

  const expected = [first, second].sort((a, b) =>
    a.booking.id.localeCompare(b.booking.id),
  )[1];

  assert.deepEqual(withDraft.latestBookingDraft, {
    conversationId: expected.conversation.id,
    eventType: expected.booking.event_type,
  });

  const isolated = await read(
    await call(
      "/messages/conversations?includeLatestBookingDraft=1",
      anotherCustomer,
    ),
    200,
  );
  assert.deepEqual(isolated.latestBookingDraft, {
    conversationId: otherDraft.conversation.id,
    eventType: "Another customer",
  });
  const emptyCustomer = await session("customer");
  const withoutDraft = await read(
    await call(
      "/messages/conversations?includeLatestBookingDraft=1",
      emptyCustomer,
    ),
    200,
  );
  assert.equal(withoutDraft.latestBookingDraft, null);
  const adminCustomerView = await read(
    await call("/messages/conversations?includeLatestBookingDraft=1", admin),
    200,
  );
  assert.equal(adminCustomerView.latestBookingDraft, null);
  await read(
    await call(
      "/messages/conversations?includeLatestBookingDraft=1",
      await session("super_admin"),
    ),
    403,
  );
  await read(
    await call("/messages/conversations?includeLatestBookingDraft=1"),
    401,
  );
});

test(
  "configured AMAC model submits a reviewed draft and hands package or add-on changes to staff",
  { skip: process.env.AMAC_LIVE_TOOL_TESTS !== "1" },
  async () => {
    assert.ok(
      liveGatewayKey && process.env.TEXT_MODEL,
      "Configure the Gateway model for this opt-in test",
    );
    setTestConfig({ AI_GATEWAY_API_KEY: liveGatewayKey });

    try {
      const pkg = await db
        .insertInto("packages")
        .values({
          name: "Celebration Garden",
          slug: "celebration-garden",
          max_guests: 80,
          price: 18000,
          description: "A garden-themed event package.",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const actor = await session("customer");
      const conversation = await thread(actor.id);
      async function send(body: string, reviewMessageId?: string) {
        return read(
          await call("/messages/conversation/messages", actor, {
            conversationId: conversation.id,
            requestId: randomUUID(),
            body,
            reviewMessageId,
          }),
          201,
        );
      }

      const options = await send(
        "Which of your packages fits 70 guests and a package budget of up to PHP 20,000?",
      );
      assert.equal(options.assistantError, null);
      assert.match(options.assistantMessage.body, /Celebration Garden/i);
      assert.doesNotMatch(
        options.assistantMessage.body,
        /(?:minimum|at least) (?:of )?80 (?:guests|pax)/i,
      );

      const review = await send(
        "I want to book that Celebration Garden package for a birthday, one day on 11 July 2099 in Asia/Manila, 70 guests. The contact person is Sample Customer and the phone is 09000000000. Include a note asking for a bilingual host. Those are all my details.",
      );
      assert.equal(review.assistantError, null);

      for (const value of [
        /Celebration Garden/i,
        /bilingual/i,
        /20(?:,?000|k)\b/i,
      ])
        assert.match(review.assistantMessage.body, value);

      const draft = await linkedBooking(conversation.id);
      assert.equal((await bookingDay(db, draft.id)).package_id, pkg.id);
      assert.equal(draft.submitted_at, null);

      const result = await send("Yes, submit", review.assistantMessage.id);
      assert.match(
        result.assistantMessage.body,
        /submitted for Test Organizer review/,
      );
      assert.match(
        result.assistantMessage.body,
        /message Test Organizer staff here in this chat/u,
      );
      const submitted = await linkedBooking(conversation.id);
      assert.equal(submitted.id, draft.id);
      assert.ok(submitted.submitted_at);
      assert.equal(bookingDetails(submitted).budget, draft.budget);
      assert.match(submitted.notes ?? "", /bilingual/i);

      const facts = await send(
        "Which package is currently selected on my request?",
      );
      assert.equal(facts.assistantError, null);
      assert.match(facts.assistantMessage.body, /Celebration Garden/i);

      const change = await send(
        "Can you remove the bilingual host and switch my booking to a larger package?",
      );
      assert.equal(change.assistantError, null);
      assert.match(
        change.assistantMessage.body,
        /passed this conversation to the Test Organizer team for review/u,
      );
      const staffThread = await read(
        await call(`/admin/conversations/${conversation.id}`, admin),
        200,
      );
      assert.equal(
        staffThread.conversation.aiHandoff.reason,
        "needs_admin_review",
      );
      assert.equal(staffThread.conversation.aiHandoff.pending, true);
      assert.match(staffThread.conversation.aiHandoff.summary, /bilingual/i);
      assert.match(staffThread.conversation.aiHandoff.summary, /package/i);
      assert.equal(staffThread.conversation.bookingRequestId, submitted.id);
      assert.deepEqual(await linkedBooking(conversation.id), submitted);
    } finally {
      setTestConfig({ AI_GATEWAY_API_KEY: undefined });
    }
  },
);

test("daily draft review promotes the same days once and denies another customer", async () => {
  const customer = await session("customer");
  const chat = await thread(customer.id);
  const scope = await beginTurn(chat.id, customer.id, "Review my event days");
  await saveDraft(scope, {
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    upsertDays: [
      { date: "2099-07-13", guestCount: 40, venueId: hall },
      { date: "2099-07-11", guestCount: 80, venueId: hall },
    ],
  });
  const original = await readBookingDraftData(db, chat.id);
  assert.ok(original);

  const changed = original.fields.requestedDays!.find(
    (day) => day.guestCount === 40,
  )!;

  await saveDraft(scope, {
    upsertDays: [{ eventDayId: changed.eventDayId, date: "2099-07-14" }],
  });
  const saved = await readBookingDraftData(db, chat.id);
  assert.ok(saved);
  assert.equal(
    saved.fields.requestedDays!.find(
      (day) => day.eventDayId === changed.eventDayId,
    )?.date,
    "2099-07-14",
  );
  const rejected = await updateBookingDraftData({
    ...(await toolCall(scope, "updateBookingDraft")),
    patch: {
      eventType: "Must not be saved",
      upsertDays: [{ eventDayId: changed.eventDayId, venueId: randomUUID() }],
    },
  });
  assert.equal(rejected.status, "unchanged");
  assert.equal(
    (await readBookingDraftData(db, chat.id))?.fields.eventType,
    "Wedding",
  );
  const summary = await review(scope);
  assert.match(summary.body, /40/);
  assert.match(summary.body, /80/);
  const approval = await beginTurn(chat.id, customer.id, "Send the request");
  const denied = await confirm(approval, summary.id, "continue");
  assert.equal(denied.status, "confirmation_required");
  const submitted = await confirm(approval, summary.id);
  assert.equal(submitted.status, "submitted");
  const replay = await confirm(approval, summary.id);
  assert.equal(replay.status, "submitted");
  const row = await linkedBooking(chat.id);
  assert.equal(row.id, original.id);
  assert.ok(row.submitted_at);
  const days = await db
    .selectFrom("event_days")
    .select(["id", "guest_count"])
    .select(sql<string>`event_date::text`.as("date"))
    .where("booking_request_id", "=", row.id)
    .orderBy("event_date")
    .execute();
  assert.deepEqual(
    days.map(({ date, guest_count }) => [date, guest_count]),
    [
      ["2099-07-11", 80],
      ["2099-07-14", 40],
    ],
  );
  assert.equal(
    days.find(({ date }) => date === "2099-07-14")?.id,
    changed.eventDayId,
  );
  assert.equal(
    (await call(`/booking-requests/${row.id}`, customer)).status,
    200,
  );
  assert.equal((await call(`/booking-requests/${row.id}`, other)).status, 404);
});

test("guest claim retains day identities and requires a new signed-in review", async () => {
  const token = randomUUID();
  const guest = await db
    .insertInto("guest_chat_identities")
    .values({
      organizer_id: testOrganizerId,
      token_hash: hashSessionToken(token),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const chat = await thread(null, guest.id);
  const guestScope = await beginTurn(
    chat.id,
    null,
    "Review these days",
    guest.id,
  );
  await saveDraft(guestScope, {
    eventType: "Wedding",
    timeZone: "Asia/Manila",
    contactName: "Customer",
    phoneNumber: "09123456789",
    upsertDays: [
      { date: "2099-07-13", guestCount: 40, venueId: hall },
      { date: "2099-07-11", guestCount: 80, venueId: hall },
    ],
  });
  const draft = await readBookingDraftData(db, chat.id);
  assert.ok(draft);

  const ids = draft.fields
    .requestedDays!.map(({ eventDayId }) => eventDayId)
    .sort();

  const summary = await review(guestScope);
  const customer = await session("customer");
  const claimed = {
    ...customer,
    cookie: `${customer.cookie}; em_guest=${token}`,
  };
  await read(
    await call(`/guest/conversations/${chat.id}/claim`, claimed, {}),
    200,
  );
  const claimedDraft = await readBookingDraftData(db, chat.id);
  assert.ok(claimedDraft);
  assert.equal(claimedDraft.id, draft.id);
  assert.deepEqual(
    claimedDraft.fields
      .requestedDays!.map(({ eventDayId }) => eventDayId)
      .sort(),
    ids,
  );
  const stale = await beginTurn(chat.id, customer.id, "Send it");
  assert.equal((await confirm(stale, summary.id)).status, "review_changed");
  const renewed = await beginTurn(chat.id, customer.id, "Review again");
  const signedInSummary = await review(renewed);
  const approval = await beginTurn(chat.id, customer.id, "Send it");
  assert.equal(
    (await confirm(approval, signedInSummary.id)).status,
    "submitted",
  );
  assert.equal((await linkedBooking(chat.id)).id, draft.id);
});

test("assistant and form save identical choices and linked form promotion removes the separate venue", async () => {
  const [included, separate] = await db
    .insertInto("venues")
    .values([
      {
        name: "Included Hall",
        slug: "draft-included-hall",
        published_at: new Date(),
        included_minutes: 300,
        max_guests: 60,
      },
      {
        name: "Separate Hall",
        slug: "draft-separate-hall",
        published_at: new Date(),
        included_minutes: 300,
        max_guests: 75,
      },
    ])
    .returning("id")
    .execute();
  assert.ok(included && separate);
  const pkg = await db
    .insertInto("packages")
    .values({
      name: "Draft package",
      slug: "draft-day-choices",
      max_guests: 50,
      duration_minutes: 300,
      venue_id: included.id,
      price: 2000,
      addons: JSON.stringify([
        { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 10000 },
        { id: "album", label: "Photo album", unit: "item", priceMinor: 15000 },
      ]),
      contents: JSON.stringify({
        inclusions: [{ type: "service", service_id: duo }],
        exclusions: [],
      }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const day = {
    date: "2099-07-11",
    startsAt: "2099-07-11T14:00:00+08:00",
    guestCount: 65,
    packageId: pkg.id,
    packageAddons: [
      { addonId: "hour", quantity: 2 },
      { addonId: "album", quantity: 1 },
    ],
    venueId: separate.id,
    venueMinutes: 420,
    services: [{ serviceId: duo, requestedPax: 60 }],
  };
  const overnight = {
    ...day,
    date: "2099-07-12",
    startsAt: "2099-07-12T22:00:00+08:00",
    packageAddons: [{ addonId: "hour", quantity: 2 }],
    venueId: included.id,
    venueMinutes: null,
  };
  const noDuration = {
    date: "2099-07-13",
    startsAt: "2099-07-13T14:00:00+08:00",
    services: day.services,
  };
  const requestedDays = [day, overnight, noDuration];
  const patch = { ...fields, upsertDays: requestedDays };
  const customer = await session("customer");
  const conversation = await thread(customer.id);
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Review my request.",
  );
  const turnId = randomUUID();

  const { updateBookingDraft } = createBookingDraftTools({
    db,
    turnId,
    customerMessageId: scope.customerMessageId,
    organizerId: testOrganizerId,
    draftScope: scope,
    assertActive: async () => {},
    onPersistenceFailure: () => assert.fail("Draft tracking should succeed"),
  });

  const update = await updateBookingDraft.execute!(patch, {
    toolCallId: randomUUID(),
    messages: [],
    context: {},
  });
  assert.ok(update && "status" in update);
  assert.equal(update.status, "updated");
  assert.ok("nextMissingField" in update);
  assert.equal(update.nextMissingField, null);
  const draft = await linkedBooking(conversation.id);
  const summary = await review(scope, turnId);
  assert.match(summary.body, /Extra hour × 2/);
  assert.match(summary.body, /Photo album × 1/);
  assert.match(summary.body, /420 min/);
  assert.match(summary.body, /venue’s listed capacity of 60/);
  assert.doesNotMatch(summary.body, /capacity of (50|75)/);
  const approval = await beginTurn(conversation.id, customer.id, "Yes, submit");
  assert.equal((await confirm(approval, summary.id)).status, "submitted");
  const fromChat = (
    await read(await call(`/booking-requests/${draft.id}`, customer), 200)
  ).bookingRequest.eventDays;
  const formInput = { ...form, submissionKey: randomUUID(), requestedDays };
  const fromForm = (
    await read(await call("/booking-requests", customer, formInput), 201)
  ).bookingRequest.eventDays;

  const choices = ({
    id: _id,
    updatedAt: _updatedAt,
    ...values
  }: Record<string, unknown>) => values;

  assert.deepEqual(fromChat.map(choices), fromForm.map(choices));
  assert.equal(fromChat[0].guestCount, 65);
  assert.equal(fromChat[0].endsAt, "2099-07-11T13:00:00.000Z");
  assert.equal(fromChat[0].venueExcessMinutes, 120);
  assert.equal(fromChat[1].endsAt, "2099-07-12T21:00:00.000Z");
  assert.equal(fromChat[1].endDate, "2099-07-13");
  assert.equal(fromChat[1].venueId, null);
  assert.equal(fromChat[2].endsAt, null);

  const pending = await reviewedDraft(patch);
  const correction = await beginTurn(
    pending.conversation.id,
    pending.customer.id,
    "Update my venue time and add one more hour",
  );
  const before = await readBookingDraftData(db, pending.conversation.id);
  const dayId = before?.fields.requestedDays?.[0]?.eventDayId;
  assert.ok(dayId);
  await saveDraft(correction, {
    upsertDays: [
      {
        eventDayId: dayId,
        venueMinutes: 480,
        packageAddons: [{ addonId: "hour", quantity: 3 }],
      },
    ],
  });
  const stored = await db
    .selectFrom("event_days_package as dp")
    .innerJoin("event_days_venue as dv", "dv.event_day_id", "dp.event_day_id")
    .select(["dp.addon_quantities", "dv.excess_minutes"])
    .where("dp.event_day_id", "=", dayId)
    .executeTakeFirstOrThrow();
  assert.deepEqual(stored, {
    addon_quantities: [{ addonId: "hour", quantity: 3 }],
    excess_minutes: 180,
  });
  const replaced = (
    await read(
      await call("/booking-requests", pending.customer, {
        ...formInput,
        submissionKey: randomUUID(),
        conversationId: pending.conversation.id,
        requestedDays: [{ ...day, eventDayId: dayId, venueId: included.id }],
      }),
      201,
    )
  ).bookingRequest;
  assert.equal(replaced.id, pending.draft.id);
  assert.equal(replaced.eventDays[0].venueId, null);
  assert.equal(replaced.eventDays[0].venueExcessMinutes, 0);
  assert.equal(replaced.eventDays[0].packageVenueId, included.id);
  assert.equal(
    await db
      .selectFrom("event_days_venue")
      .select("event_day_id")
      .where("event_day_id", "=", dayId)
      .executeTakeFirst(),
    undefined,
  );
});

test("venue-only draft remembers seven hours before a start time and during later edits", async () => {
  const venue = await db
    .insertInto("venues")
    .values({
      name: "Seven hour draft hall",
      slug: "seven-hour-draft-hall",
      published_at: new Date(),
      included_minutes: 300,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const customer = await session("customer");
  const conversation = await thread(customer.id);
  const scope = await beginTurn(
    conversation.id,
    customer.id,
    "Book the hall for 7 hours.",
  );

  const { updateBookingDraft } = createBookingDraftTools({
    db,
    turnId: randomUUID(),
    customerMessageId: scope.customerMessageId,
    organizerId: testOrganizerId,
    draftScope: scope,
    assertActive: async () => {},
    onPersistenceFailure: () => assert.fail("Draft tracking should succeed"),
  });

  const result = await updateBookingDraft.execute!(
    {
      ...fields,
      upsertDays: [
        { date: "2099-07-18", venueId: venue.id, venueMinutes: 420 },
      ],
    },
    { toolCallId: randomUUID(), messages: [], context: {} },
  );
  assert.ok(result && "status" in result && result.status === "updated");

  async function currentDay() {
    const draft = await readBookingDraftData(db, conversation.id);
    const day = draft?.fields.requestedDays?.[0];
    assert.ok(day?.eventDayId);

    return { ...day, eventDayId: day.eventDayId };
  }

  const initial = await currentDay();
  assert.equal(initial.venueMinutes, 420);
  assert.equal(initial.endsAt, null);

  for (const [date, hour, endHour] of [
    ["2099-07-18", "06", "13"],
    ["2099-07-19", "07", "14"],
  ]) {
    const next = await beginTurn(
      conversation.id,
      customer.id,
      "Update the schedule.",
    );
    await saveDraft(next, {
      upsertDays: [
        {
          eventDayId: initial.eventDayId,
          date,
          startsAt: `${date}T${hour}:00:00Z`,
        },
      ],
    });
    const saved = await currentDay();
    assert.equal(saved.venueMinutes, 420);
    assert.equal(saved.endsAt, `${date}T${endHour}:00:00.000Z`);
  }

  const stored = await db
    .selectFrom("event_days_venue")
    .select("excess_minutes")
    .where("event_day_id", "=", initial.eventDayId)
    .executeTakeFirstOrThrow();
  assert.equal(stored.excess_minutes, 120);
});
