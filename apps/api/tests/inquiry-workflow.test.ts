import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { nextBookingRevision } from "../src/data/booking-requests/booking-revision.js";
import {
  inquiryWorkflowSchema,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { getInquiryAgreedScope } from "../src/data/booking-requests/get-inquiry-agreed-scope.js";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_inquiry_workflow_${randomUUID().replaceAll("-", "")}`;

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
    .sort((a, b) => a.name.localeCompare(b.name)))
    await pool.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );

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

async function organizer(name: string) {
  const { id } = await db
    .insertInto("organizers")
    .values({
      name,
      slug: `inquiry-${randomUUID()}`,
      published_at: new Date(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
}

async function account(
  organizerId?: string,
  role: "admin" | "customer" = "customer",
) {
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
      expires_at: new Date(Date.now() + 60 * 60 * 1000),
    })
    .execute();

  if (organizerId)
    await db
      .insertInto("organizer_memberships")
      .values({
        organizer_id: organizerId,
        user_id: id,
        role,
      })
      .execute();

  return {
    Cookie: `em_session=${token}`,
    ...(organizerId ? { "X-Organizer-Id": organizerId } : {}),
  } as Record<string, string>;
}

async function call(
  path: string,
  status: number,
  headers: Record<string, string> = {},
  body?: unknown,
  runtime = app,
) {
  const response = await runtime.request(`/v1${path}`, {
    headers:
      body === undefined
        ? headers
        : { ...headers, "Content-Type": "application/json" },
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

async function submitInquiry(
  organizerId: string,
  customer: Record<string, string>,
) {
  return (await call(`/organizers/${organizerId}/inquiries`, 201, customer, {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Ana Luna",
    phoneNumber: "+63 917 123 4567",
    timeZone: "Asia/Manila",
    requestedDays: [{ date: "2099-12-05" }],
    guestCount: 80,
    venueMode: "outside",
    venueDetails: "Hilltop Pavilion",
  })) as { inquiryId: string; conversationId: string };
}

const operations = "/organizer-operations";

const workflowPath = (id: string) => `${operations}/inquiries/${id}/workflow`;

const actionPayload = (
  expectedRevision: number,
  action: InquiryWorkflowAction,
  expectedBookingRevision?: string,
) => ({
  requestId: randomUUID(),
  expectedRevision,
  expectedBookingRevision,
  action,
});

test("workflow actions retain private scope and history, serialize retries and deliver public milestones", async () => {
  const business = await organizer("AMAC");
  const otherBusiness = await organizer("Luna Events");
  const member = await account(business);
  const otherMember = await account(otherBusiness, "admin");
  const customer = await account();
  const otherCustomer = await account();
  await db
    .insertInto("business_information")
    .values({
      organizer_id: business,
      information: JSON.stringify({
        hours: { timeZone: "America/Los_Angeles" },
      }),
    })
    .execute();
  const { inquiryId, conversationId } = await submitInquiry(business, customer);
  const path = workflowPath(inquiryId);
  const customerThread = `/messages/conversations/${conversationId}`;
  const organizerThread = `${operations}/conversations/${conversationId}`;
  const start = inquiryWorkflowSchema.parse(
    await call(path, 200, member, undefined, edge),
  );
  assert.equal(start.timeZone, "America/Los_Angeles");
  assert.equal(start.submittedScope.guestCount, 80);
  assert.equal(start.submittedScope.venue, "Hilltop Pavilion");
  assert.equal(start.revision, 0);
  assert.ok(start.checks.every((check) => check.status === "unchecked"));
  await call(path, 401);
  await call(path, 403, { ...customer, "X-Organizer-Id": business });
  await call(path, 404, otherMember);
  await call(
    path,
    404,
    otherMember,
    actionPayload(0, { kind: "complete_follow_up" }),
  );
  await call(customerThread, 404, otherCustomer);
  assert.equal(await getInquiryAgreedScope(db, inquiryId), null);

  let revision = start.revision;
  await db
    .updateTable("booking_requests")
    .set({ updated_at: nextBookingRevision })
    .where("id", "=", inquiryId)
    .execute();
  await call(
    path,
    409,
    member,
    actionPayload(
      revision,
      {
        kind: "record_check",
        group: "date_and_crew",
        status: "issue",
        note: "Stale review",
      },
      start.bookingRevision,
    ),
  );
  let expectedBookingRevision = inquiryWorkflowSchema.parse(
    await call(path, 200, member),
  ).bookingRevision;
  async function save(action: InquiryWorkflowAction) {
    const result = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        member,
        actionPayload(revision, action, expectedBookingRevision),
      ),
    );
    assert.equal(result.revision, ++revision);
    expectedBookingRevision = result.bookingRevision;

    return result;
  }
  const savedCheck = await save({
    kind: "record_check",
    group: "date_and_crew",
    status: "issue",
    note: "Saturday crew booked",
  });
  assert.ok(savedCheck.checks[0]?.checkedAt);
  await save({
    kind: "record_check",
    group: "venue_and_setup",
    status: "works",
    note: "Venue manager confirmed Saturday access",
  });
  await save({
    kind: "record_check",
    group: "services_and_budget",
    status: "works",
    note: "Budget reviewed",
  });
  const bookingRevision = (
    await db
      .selectFrom("booking_requests")
      .select("updated_at")
      .where("id", "=", inquiryId)
      .executeTakeFirstOrThrow()
  ).updated_at;
  const changed = await save({
    kind: "record_agreement",
    scope: { eventDate: "2099-12-06" },
  });
  assert.deepEqual(
    changed.checks.map(({ stale }) => stale),
    [true, true, false],
  );
  assert.equal(
    changed.checks[0]?.scope.find(({ label }) => label === "Date")?.value,
    "2099-12-05",
  );
  assert.equal(
    changed.checks[0]?.currentScope?.find(({ label }) => label === "Date")
      ?.value,
    "2099-12-06",
  );
  assert.equal(changed.checks[2]?.currentScope, undefined);
  assert.ok(
    changed.history.some(({ note }) => note === "Saturday crew booked"),
  );
  const memberToken = member.Cookie.match(/em_session=([^;]+)/)?.[1];
  assert.ok(memberToken);
  const memberId = (
    await db
      .selectFrom("sessions")
      .select("user_id")
      .where("token_hash", "=", hashSessionToken(memberToken))
      .executeTakeFirstOrThrow()
  ).user_id;
  const guestUpdate = await save({
    kind: "record_agreement",
    scope: { guestCount: 100 },
  });
  assert.deepEqual(
    guestUpdate.checks.map(({ stale }) => stale),
    [true, true, true],
  );
  assert.equal(guestUpdate.submittedScope.guestCount, 80);
  assert.deepEqual(await getInquiryAgreedScope(db, inquiryId), {
    eventDate: "2099-12-06",
    guestCount: 100,
  });
  assert.ok(
    (
      await db
        .selectFrom("booking_requests")
        .select("updated_at")
        .where("id", "=", inquiryId)
        .executeTakeFirstOrThrow()
    ).updated_at > bookingRevision,
  );
  const rechecked = await save({
    kind: "record_check",
    group: "date_and_crew",
    status: "works",
    note: "Sunday crew available",
  });
  assert.equal(rechecked.checks[0]?.stale, false);
  assert.equal(rechecked.checks[0]?.currentScope, undefined);
  assert.equal(
    rechecked.checks[0]?.scope.find(({ label }) => label === "Date")?.value,
    "2099-12-06",
  );

  const reminder = await save({
    kind: "set_follow_up",
    action: "Call venue",
    dueOn: "2099-12-03",
  });
  assert.deepEqual(reminder.followUp, {
    action: "Call venue",
    dueOn: "2099-12-03",
    timeZone: "America/Los_Angeles",
  });
  const rescheduled = await save({
    kind: "set_follow_up",
    action: "Call venue",
    dueOn: "2099-12-04",
  });
  assert.equal(rescheduled.followUp?.dueOn, "2099-12-04");
  assert.equal((await save({ kind: "complete_follow_up" })).followUp, null);
  await call(
    path,
    409,
    member,
    actionPayload(revision - 1, { kind: "complete_follow_up" }),
  );
  const schedule = {
    kind: "schedule_consultation",
    type: "call",
    date: "2099-12-02",
    time: "10:00",
    location: "https://meet.google.com/abc-defg-hij",
  } as const;
  await call(
    path,
    400,
    member,
    actionPayload(revision, { ...schedule, location: "javascript:alert(1)" }),
  );
  await call(
    path,
    400,
    member,
    actionPayload(revision, {
      ...schedule,
      type: "visit",
      location: schedule.location,
    }),
  );
  const request = actionPayload(revision, schedule);
  const [first, replay] = await Promise.all([
    call(path, 200, member, request),
    call(path, 200, member, request),
  ]);
  assert.deepEqual(first, replay);
  revision++;
  assert.equal(first.consultation.timeZone, "America/Los_Angeles");
  await call(path, 409, member, {
    ...request,
    action: { ...schedule, time: "11:00" },
  });
  const moved = await save({
    ...schedule,
    type: "visit",
    time: "11:00",
    location: "52 Hilltop Avenue, Quezon City",
  });
  assert.equal(moved.consultation?.time, "11:00");
  assert.equal(
    (await save({ kind: "cancel_consultation" })).consultation?.status,
    "cancelled",
  );
  await save(schedule);
  const outcome = await save({
    kind: "record_consultation_outcome",
    decisions: "Private decision",
    nextAction: "Confirm access",
    dueOn: "2099-12-04",
  });
  assert.equal(outcome.consultation?.status, "completed");
  assert.equal(outcome.followUp?.action, "Confirm access");
  await call(
    path,
    400,
    member,
    actionPayload(revision, {
      kind: "close",
      reason: "other",
      note: null,
      publicExplanation: null,
    }),
  );
  const close = actionPayload(revision, {
    kind: "close",
    reason: "other",
    note: "Private closure detail",
    publicExplanation: "Thanks for considering us.",
  });
  const closed = await call(path, 200, member, close);
  assert.deepEqual(await call(path, 200, member, close), closed);
  assert.ok(closed.closedAt);
  assert.equal(closed.followUp, null);
  assert.equal(closed.history[0].note, "Private closure detail");
  const auditRows = await db
    .selectFrom("audit_events")
    .select([
      "organizer_id",
      "actor_id",
      "action",
      "entity_type",
      "entity_id",
      "inquiry_workflow_booking_id",
      "metadata",
    ])
    .where("inquiry_workflow_booking_id", "=", inquiryId)
    .orderBy("created_at")
    .execute();
  assert.equal(auditRows.length, closed.revision);
  assert.ok(
    auditRows.every(
      (row) =>
        row.organizer_id === business &&
        row.actor_id === memberId &&
        row.action === "inquiry.workflow_changed" &&
        row.entity_type === "booking_request" &&
        row.entity_id === inquiryId &&
        row.inquiry_workflow_booking_id === inquiryId,
    ),
  );
  const metadataKeys = [
    "note",
    "request",
    "requestId",
    "revision",
    "scope",
    "summary",
  ];
  assert.ok(
    auditRows.every(
      ({ metadata }) =>
        JSON.stringify(Object.keys(metadata as object).sort()) ===
        JSON.stringify(metadataKeys),
    ),
  );
  assert.ok(
    auditRows.some(
      ({ metadata }) =>
        (metadata as { note: string }).note === "Private closure detail",
    ),
  );
  await call(
    path,
    409,
    member,
    actionPayload(closed.revision, {
      kind: "set_follow_up",
      action: "Test",
      dueOn: "2099-12-04",
    }),
  );

  const milestones = await db
    .selectFrom("messages")
    .select(["id", "inquiry_milestone", "body"])
    .where("conversation_id", "=", conversationId)
    .where("inquiry_milestone", "is not", null)
    .orderBy("created_at")
    .execute();
  assert.deepEqual(
    milestones.map(({ inquiry_milestone }) => inquiry_milestone),
    [
      "agreed_details_updated",
      "agreed_details_updated",
      "consultation_scheduled",
      "consultation_rescheduled",
      "consultation_cancelled",
      "consultation_scheduled",
      "inquiry_closed",
    ],
  );
  const read = await call(customerThread, 200, customer);
  const organizerRead = await call(organizerThread, 200, member);

  for (const thread of [read, organizerRead]) {
    assert.ok(
      thread.messages.some(({ body }: { body: string }) =>
        body.includes("Thanks for considering us."),
      ),
    );
    assert.ok(
      thread.messages.some(({ body }: { body: string }) =>
        body.includes(schedule.location),
      ),
    );
    assert.doesNotMatch(
      JSON.stringify(thread),
      /Saturday crew booked|Private closure detail|Private decision|Confirm access/,
    );
  }

  const permission = await pool.query<{ allowed: boolean }>(
    `select has_table_privilege(role, 'audit_events', 'SELECT') as allowed from unnest(array['anon', 'authenticated']) as role`,
  );
  assert.ok(permission.rows.every(({ allowed }) => !allowed));
});

test("public actions without an authorized thread leave the private workflow unchanged", async () => {
  const business = await organizer("Events By the Bay");
  const admin = await account(business, "admin");
  const member = await account(business);
  const customer = await account();
  const { inquiryId, conversationId } = await submitInquiry(business, customer);
  await db
    .updateTable("conversations")
    .set({ booking_request_id: null })
    .where("id", "=", conversationId)
    .execute();
  const path = workflowPath(inquiryId);
  await call(
    path,
    409,
    admin,
    actionPayload(0, {
      kind: "close",
      reason: "client_declined",
      note: null,
      publicExplanation: null,
    }),
  );
  const state = await call(path, 200, admin);
  assert.equal(state.closedAt, null);
  assert.equal(state.revision, 0);
  assert.deepEqual(state.history, []);

  await db
    .updateTable("booking_requests")
    .set({ submission_key: null })
    .where("id", "=", inquiryId)
    .execute();
  await call(path, 404, member);
  await call(
    path,
    404,
    member,
    actionPayload(0, { kind: "complete_follow_up" }),
  );
  const updated = await call(
    path,
    200,
    admin,
    actionPayload(
      0,
      {
        kind: "record_check",
        group: "venue_and_setup",
        status: "unchecked",
        note: null,
      },
      state.bookingRevision,
    ),
  );
  assert.equal(updated.revision, 1);
});

function customerPatch(
  path: string,
  headers: Record<string, string>,
  input: unknown,
) {
  return app.request(`/v1/booking-requests/${path}`, {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

test("declined and cancelled inquiries reject new staff workflow, proposal and waiting actions", async () => {
  const business = await organizer("History");
  const member = await account(business, "admin");
  const customer = await account();

  for (const status of ["declined", "cancelled"] as const) {
    const { inquiryId, conversationId } = await submitInquiry(
      business,
      customer,
    );
    await db
      .updateTable("booking_requests")
      .set({ status })
      .where("id", "=", inquiryId)
      .execute();
    const inquiry = `${operations}/inquiries/${inquiryId}`;
    const state = inquiryWorkflowSchema.parse(
      await call(workflowPath(inquiryId), 200, member),
    );
    assert.equal(state.terminalState, status);
    assert.equal(state.closedAt, null);
    const actions: InquiryWorkflowAction[] = [
      { kind: "record_agreement", scope: { guestCount: 100 } },
      {
        kind: "schedule_consultation",
        type: "visit",
        date: "2099-12-01",
        time: "12:00",
        location: "Grand Hall",
      },
      { kind: "set_follow_up", action: "Check date", dueOn: "2099-12-01" },
    ];

    for (const action of actions)
      await call(
        workflowPath(inquiryId),
        409,
        member,
        actionPayload(0, action, state.bookingRevision),
      );

    await call(`${inquiry}/clear-wait`, 409, member, {
      waitingMessageId: randomUUID(),
    });
    await call(`${inquiry}/custom-package`, 409, member, {
      name: "Closed inquiry proposal",
      maxGuests: 100,
      price: { kind: "fixed", currency: "PHP", amountMinor: 10000 },
      expectedBookingUpdatedAt: state.bookingRevision,
    });
    await call(
      `${operations}/conversations/${conversationId}/messages`,
      409,
      member,
      {
        requestId: randomUUID(),
        body: "Please confirm",
        waitForReply: true,
      },
    );
    await call("/messages/conversation/messages", 201, customer, {
      requestId: randomUUID(),
      conversationId,
      body: "Thank you",
    });
    const persisted = inquiryWorkflowSchema.parse(
      await call(workflowPath(inquiryId), 200, member),
    );
    assert.equal(persisted.terminalState, status);
    assert.deepEqual(persisted.history, []);
    assert.equal(persisted.agreedScope, null);
    assert.equal(persisted.consultation, null);
    assert.equal(persisted.followUp, null);
  }
});

test("cancelling a confirmable quoted inquiry keeps its issued quotation visible and prevents confirmation", async () => {
  const business = await organizer("Quoted inquiry");
  const owner = await account(business, "admin");
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("organizer_id", "=", business)
    .execute();
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  const { bookingRequest: initialBooking } = await call(inquiry, 200, owner);
  await call(`${inquiry}/custom-package`, 200, owner, {
    name: "Reception",
    maxGuests: 120,
    price: { kind: "fixed", currency: "PHP", amountMinor: 10000 },
    expectedBookingUpdatedAt: initialBooking.updatedAt,
  });
  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    owner,
  );
  const offer = {
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
    expectedDraftRevision: null,
    packageId: preparation.packageId,
    currentOffer: null,
    revisionReason: null,
    items: [],
  };
  const { quotation } = await call(`${inquiry}/quotations/send`, 200, owner, {
    ...offer,
    requestId: randomUUID(),
  });
  const rule = await call(`${inquiry}/confirmation/rule`, 200, owner, {
    expectedRevision: null,
    rule: { authority: "owner", evidencePrompt: "Agreement reference" },
  });
  assert.equal(rule.canConfirm, true);
  const cancelled = await customerPatch(inquiryId + "/cancel", customer, {
    reason: "Changed plans",
  });
  assert.equal(cancelled.status, 200, await cancelled.clone().text());
  const { bookingRequest: current } = await cancelled.json();
  assert.equal(current.status, "cancelled");
  assert.equal(current.salesMilestone, null);
  const revision = {
    ...offer,
    expectedBookingUpdatedAt: current.updatedAt,
    currentOffer: { id: quotation.id, updatedAt: quotation.updatedAt },
    revisionReason: "Updated scope",
  };
  await call(`${inquiry}/quotations/draft`, 409, owner, revision);
  await call(`${inquiry}/quotations/send`, 409, owner, {
    ...revision,
    requestId: randomUUID(),
  });
  await call(`${inquiry}/confirmation`, 409, owner, {
    quotationId: quotation.id,
    ruleRevision: rule.ruleRevision,
    evidence: "On file",
    tasks: [],
  });
  const saved = await call(`${inquiry}/confirmation`, 200, owner);
  assert.equal(saved.canConfirm, false);
  assert.equal(saved.brief, null);
  assert.equal(saved.currentQuote.id, quotation.id);
});

test("customer cancellation waiting on a confirmation sees the workflow committed under the booking lock", async () => {
  const business = await organizer("Confirmation");
  const customer = await account();
  const owner = await account(business, "admin");
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("organizer_id", "=", business)
    .execute();
  const { inquiryId } = await submitInquiry(business, customer);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  const { bookingRequest: initialBooking } = await call(inquiry, 200, owner);
  await call(`${inquiry}/custom-package`, 200, owner, {
    name: "Confirmed reception",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 10000 },
    expectedBookingUpdatedAt: initialBooking.updatedAt,
  });
  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    owner,
  );
  const { quotation } = await call(`${inquiry}/quotations/send`, 200, owner, {
    requestId: randomUUID(),
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
    expectedDraftRevision: null,
    packageId: preparation.packageId,
    currentOffer: null,
    revisionReason: null,
    items: [],
  });
  await call(`${inquiry}/confirmation/rule`, 200, owner, {
    expectedRevision: null,
    rule: { authority: "owner", evidencePrompt: "Agreement reference" },
  });
  const ownerToken = owner.Cookie.match(/em_session=([^;]+)/)?.[1];
  assert.ok(ownerToken);
  const ownerId = (
    await db
      .selectFrom("sessions")
      .select("user_id")
      .where("token_hash", "=", hashSessionToken(ownerToken))
      .executeTakeFirstOrThrow()
  ).user_id;
  const ruleSnapshot = (
    await db
      .selectFrom("organizers")
      .select("confirmation_rule")
      .where("id", "=", business)
      .executeTakeFirstOrThrow()
  ).confirmation_rule;
  const path = workflowPath(inquiryId);
  const start = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  const client = await pool.connect();
  let pending: Promise<Response> | undefined;

  try {
    await client.query("begin");
    const {
      rows: [lock],
    } = await client.query(
      "select pg_backend_pid() as pid from booking_requests where id = $1 for update",
      [inquiryId],
    );
    pending = Promise.resolve(
      customerPatch(inquiryId + "/cancel", customer, {
        reason: "Changed plans",
      }),
    );
    const deadline = Date.now() + 10000;
    let blocked = false;

    while (!blocked && Date.now() < deadline) {
      const result = await pool.query(
        "select exists (select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))) as blocked",
        [lock.pid],
      );
      blocked = result.rows[0].blocked;

      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.ok(blocked, "Cancellation must wait for the booking lock");
    await client.query(
      `insert into inquiry_event_briefs
        (booking_request_id, organizer_id, quotation_id, confirmed_by, rule_snapshot, evidence, tasks)
       values ($1, $2, $3, $4, $5::jsonb, 'Agreement recorded', '[]'::jsonb)`,
      [
        inquiryId,
        business,
        quotation.id,
        ownerId,
        JSON.stringify(ruleSnapshot),
      ],
    );
    await client.query("commit");
    assert.equal((await pending).status, 409);
  } finally {
    await client.query("rollback");
    client.release();
    await pending;
  }

  const times = await customerPatch(
    `${inquiryId}/requested-days/2099-12-05/times`,
    customer,
    {
      startsAt: "2099-12-05T01:00:00Z",
      endsAt: "2099-12-05T02:00:00Z",
      expectedUpdatedAt: start.bookingRevision,
    },
  );
  assert.equal(times.status, 409);
  const { bookingRequest } = await call(
    `/booking-requests/${inquiryId}`,
    200,
    customer,
  );
  assert.equal(bookingRequest.salesMilestone, "booking_confirmed");
  assert.equal(bookingRequest.status, "under_review");
  assert.equal(bookingRequest.updatedAt, start.bookingRevision);
  assert.equal(bookingRequest.requestedDays[0].startsAt, null);
  assert.equal((await call(path, 200, owner)).terminalState, "confirmed");
});
