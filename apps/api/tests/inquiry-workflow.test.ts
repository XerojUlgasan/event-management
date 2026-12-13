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
    guestCount: 22,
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
  const member = await account(business, "admin");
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
  assert.equal(start.submittedScope.guestCount, 22);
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
  assert.deepEqual(await getInquiryAgreedScope(db, inquiryId), {});
  assert.deepEqual(start.agreedDetails, {});
  assert.deepEqual(start.consultations, []);
  assert.equal(start.resolvedDetails.guestCount, 22);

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
        dayId: start.days[0]!.id,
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
  const memberToken = member.Cookie.match(/em_session=([^;]+)/)?.[1];
  assert.ok(memberToken);
  const memberId = (
    await db
      .selectFrom("sessions")
      .select("user_id")
      .where("token_hash", "=", hashSessionToken(memberToken))
      .executeTakeFirstOrThrow()
  ).user_id;
  const savedCheck = await save({
    kind: "record_check",
    dayId: start.days[0]!.id,
    group: "date_and_crew",
    status: "issue",
    note: "Saturday crew booked",
  });
  assert.ok(
    savedCheck.checks.find(
      (check) =>
        check.dayId === start.days[0]!.id && check.group === "date_and_crew",
    )?.checkedAt,
  );
  const agreement = await save({
    kind: "record_agreement",
    scope: { guestCount: 30 },
  });
  assert.equal(agreement.submittedScope.guestCount, 22);
  assert.equal(agreement.resolvedDetails.guestCount, 30);
  assert.ok(
    agreement.history.some(({ note }) => note === "Saturday crew booked"),
  );
  assert.deepEqual(await getInquiryAgreedScope(db, inquiryId), {
    guestCount: 30,
  });
  const reloaded = inquiryWorkflowSchema.parse(await call(path, 200, member));
  assert.deepEqual(reloaded.checks, agreement.checks);
  assert.deepEqual(reloaded.agreedDetails, agreement.agreedDetails);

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
  assert.equal(first.consultations.length, 1);
  const firstCall = first.consultations[0];
  assert.equal(firstCall.timeZone, "America/Los_Angeles");
  await call(path, 409, member, {
    ...request,
    action: { ...schedule, time: "11:00" },
  });
  const both = await save({
    ...schedule,
    type: "visit",
    time: "11:00",
    location: "52 Hilltop Avenue, Quezon City",
  });
  assert.equal(both.consultations.length, 2);

  const visit = both.consultations.find((entry) => entry.kind === "visit")!;

  assert.ok(visit);
  assert.notEqual(visit.id, firstCall.id);
  const move = {
    ...schedule,
    kind: "reschedule_consultation" as const,
    consultationId: firstCall.id,
    time: "15:00",
  };
  await call(path, 409, member, actionPayload(revision - 1, move));
  await call(
    path,
    409,
    member,
    actionPayload(revision, { ...move, consultationId: randomUUID() }),
  );
  await call(path, 400, member, {
    requestId: randomUUID(),
    expectedRevision: revision,
    action: { kind: "cancel_consultation" },
  });
  const otherInquiry = await submitInquiry(business, await account());
  await call(
    workflowPath(otherInquiry.inquiryId),
    409,
    member,
    actionPayload(0, move),
  );
  const moved = await save(move);
  assert.deepEqual(
    moved.consultations.find((entry) => entry.id === visit.id),
    visit,
  );
  assert.equal(
    moved.consultations.find((entry) => entry.id === firstCall.id)?.time,
    "15:00",
  );
  const cancel = {
    kind: "cancel_consultation" as const,
    consultationId: firstCall.id,
  };
  const cancelled = await save(cancel);
  assert.equal(
    cancelled.consultations.find((entry) => entry.id === firstCall.id)?.status,
    "cancelled",
  );
  assert.deepEqual(
    cancelled.consultations.find((entry) => entry.id === visit.id),
    visit,
  );
  await call(path, 409, member, actionPayload(revision, move));
  await save({
    kind: "set_follow_up",
    action: "Earlier staff action",
    dueOn: "2099-12-03",
  });
  const outcome = await save({
    kind: "record_consultation_outcome",
    consultationId: visit.id,
    decisions: "Private decision",
    nextAction: "Confirm access",
    dueOn: "2099-12-04",
  });
  assert.equal(outcome.followUp?.action, "Confirm access");
  assert.equal(outcome.history[0]?.note, "Private decision");
  assert.ok(
    outcome.history[0]?.scope.some((entry) => entry.value === visit.location),
  );
  const afterOutcome = inquiryWorkflowSchema.parse(
    await call(path, 200, member, undefined, edge),
  );
  assert.deepEqual(afterOutcome.consultations, outcome.consultations);
  assert.deepEqual(afterOutcome.followUp, outcome.followUp);
  assert.deepEqual(
    afterOutcome.consultations.find((entry) => entry.id === visit.id),
    { ...visit, status: "completed", decisions: "Private decision" },
  );
  assert.equal(
    afterOutcome.consultations.find((entry) => entry.id === firstCall.id)
      ?.decisions,
    null,
  );
  await call(
    path,
    409,
    member,
    actionPayload(revision, { ...cancel, consultationId: visit.id }),
  );
  const appointments = await pool.query(
    "select id, created_by, status, scheduled_at, decisions from inquiry_consultations where booking_request_id = $1 order by scheduled_at",
    [inquiryId],
  );
  assert.equal(appointments.rowCount, 2);
  assert.ok(appointments.rows.every((row) => row.created_by === memberId));
  assert.equal(appointments.rows[0].id, visit.id);
  assert.equal(appointments.rows[0].decisions, "Private decision");
  assert.equal(
    appointments.rows[1].scheduled_at.toISOString(),
    "2099-12-02T23:00:00.000Z",
  );
  const {
    rows: [workflow],
  } = await pool.query(
    "select details from inquiry_workflows where booking_request_id = $1",
    [inquiryId],
  );
  assert.deepEqual(workflow.details, {});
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
      "consultation_scheduled",
      "consultation_scheduled",
      "consultation_rescheduled",
      "consultation_cancelled",
      "inquiry_closed",
    ],
  );

  const rescheduleMessage = milestones.find(
    (row) => row.inquiry_milestone === "consultation_rescheduled",
  )!.body;

  assert.match(rescheduleMessage, /Previously.*10:00/);
  assert.match(rescheduleMessage, /15:00/);

  const cancellationMessage = milestones.find(
    (row) => row.inquiry_milestone === "consultation_cancelled",
  )!.body;

  assert.match(cancellationMessage, /Video call/);
  assert.match(cancellationMessage, /2099-12-02/);
  assert.match(cancellationMessage, /15:00/);
  assert.doesNotMatch(cancellationMessage, /Hilltop Avenue/);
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

  for (const action of [
    { kind: "record_agreement", scope: { guestCount: 30 } },
    {
      kind: "schedule_consultation",
      type: "visit",
      date: "2099-12-04",
      time: "10:00",
      location: "Garden Terrace",
    },
  ] as const) {
    await call(
      path,
      409,
      admin,
      actionPayload(0, action, state.bookingRevision),
    );
    assert.deepEqual(await call(path, 200, admin), state);
  }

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
        dayId: state.days[0].id,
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

test("later customer time entry flags only previously checked date inputs, under the booking revision", async () => {
  const business = await organizer("Time entry");
  const admin = await account(business, "admin");
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));

  for (const { dayId, group } of state.checks) {
    state = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        admin,
        actionPayload(
          state.revision,
          { kind: "record_check", dayId, group, status: "works", note: null },
          state.bookingRevision,
        ),
      ),
    );
  }

  const saved = await customerPatch(
    `${inquiryId}/requested-days/2099-12-05/times`,
    customer,
    {
      startsAt: "2099-12-05T10:00:00Z",
      endsAt: "2099-12-05T18:00:00Z",
      expectedUpdatedAt: state.bookingRevision,
    },
  );
  assert.equal(saved.status, 200, await saved.clone().text());
  const current = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  assert.notEqual(current.bookingRevision, state.bookingRevision);
  for (const check of current.checks) {
    assert.equal(check.stale, check.dayId === state.days[0]!.id);
  }
  const recheck = {
    kind: "record_check",
    dayId: state.days[0]!.id,
    group: "date_and_crew",
    status: "works",
    note: null,
  } as const;
  await call(
    path,
    409,
    admin,
    actionPayload(state.revision, recheck, state.bookingRevision),
  );
  const reviewed = inquiryWorkflowSchema.parse(
    await call(
      path,
      200,
      admin,
      actionPayload(current.revision, recheck, current.bookingRevision),
    ),
  );
  assert.equal(
    reviewed.checks.find(
      (check) =>
        check.dayId === state.days[0]!.id && check.group === "date_and_crew",
    )?.stale,
    false,
  );
});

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
    assert.deepEqual(persisted.agreedDetails, {});
    assert.deepEqual(persisted.consultations, []);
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
  assert.equal(bookingRequest.eventDays[0].startsAt, null);
  assert.equal((await call(path, 200, owner)).terminalState, "confirmed");
  await call(
    path,
    409,
    owner,
    actionPayload(
      start.revision,
      { kind: "record_agreement", scope: { guestCount: 30 } },
      start.bookingRevision,
    ),
  );
});

test("day checks, quotation scope and confirmation remain independent across three days", async () => {
  const business = await organizer("Three day event");
  const owner = await account(business, "admin");
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("organizer_id", "=", business)
    .execute();
  const customer = await account();
  const { inquiryId, conversationId } = await submitInquiry(business, customer);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  const plan = (date: string, service: string, hours: number) => ({
    date,
    startsAt: `${date}T06:00:00Z`,
    endsAt: `${date}T10:00:00Z`,
    venueId: null,
    venueName: "Garden Hall",
    venueDetails: null,
    setup: "Indoor",
    services: [
      { serviceId: null, name: service, hours, notes: "Private service note" },
    ],
  });
  async function save(action: InquiryWorkflowAction) {
    state = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        owner,
        actionPayload(state.revision, action, state.bookingRevision),
      ),
    );
    return state;
  }
  const firstId = state.days[0]!.id;
  await save({
    kind: "save_day",
    dayId: firstId,
    day: plan("2099-12-20", "Photography", 4),
  });
  assert.equal(
    state.days.find((day) => day.id === firstId)?.date,
    "2099-12-20",
  );
  await save({
    kind: "save_day",
    dayId: null,
    day: plan("2099-12-21", "Photography", 3),
  });
  await save({
    kind: "save_day",
    dayId: null,
    day: plan("2099-12-22", "Catering", 5),
  });
  const ids = state.days.map((day) => day.id);
  assert.equal(new Set(ids).size, 3);
  const groups = ["date_and_crew", "venue_and_setup", "services"] as const;
  await save({
    kind: "record_check",
    dayId: null,
    group: "budget",
    status: "works",
    note: "Private budget review",
  });
  for (const day of state.days) {
    for (const group of groups) {
      const issue =
        (day.date === "2099-12-21" && group === "venue_and_setup") ||
        (day.date === "2099-12-22" && group === "services");
      await save({
        kind: "record_check",
        dayId: day.id,
        group,
        status: issue ? "issue" : "works",
        note: null,
      });
    }
  }
  const { bookingRequest } = await call(inquiry, 200, owner);
  await call(`${inquiry}/custom-package`, 200, owner, {
    name: "Reception",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 10000 },
    expectedBookingUpdatedAt: bookingRequest.updatedAt,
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
  assert.equal(quotation.totalMinor, 10000);
  assert.deepEqual(
    quotation.scope.days.map((day: { id: string }) => day.id).sort(),
    [...ids].sort(),
  );
  const savedScope = structuredClone(quotation.scope);
  const rule = await call(`${inquiry}/confirmation/rule`, 200, owner, {
    expectedRevision: null,
    rule: { authority: "owner", evidencePrompt: "Agreement reference" },
  });
  const confirmation = {
    quotationId: quotation.id,
    ruleRevision: rule.ruleRevision,
    evidence: "Private evidence",
    tasks: [],
  };
  state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  await call(`${inquiry}/confirmation`, 409, owner, confirmation);
  const second = state.days.find((day) => day.date === "2099-12-21")!;
  await save({
    kind: "record_check",
    dayId: second.id,
    group: "venue_and_setup",
    status: "works",
    note: null,
  });
  await call(`${inquiry}/confirmation`, 409, owner, confirmation);
  const third = state.days.find((day) => day.date === "2099-12-22")!;
  await save({
    kind: "record_check",
    dayId: third.id,
    group: "services",
    status: "works",
    note: null,
  });
  await call(`${inquiry}/confirmation`, 200, owner, confirmation);
  await call(`${inquiry}/confirmation`, 200, owner, confirmation);
  const confirmed = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  assert.deepEqual(confirmed.days.map((day) => day.id).sort(), [...ids].sort());
  assert.ok(confirmed.days.every((day) => day.status === "scheduled"));
  const counts = await pool.query(
    `select (select count(*) from inquiry_event_briefs where booking_request_id = $1)::int as briefs,
      (select count(*) from messages where conversation_id = $2 and inquiry_milestone = 'booking_confirmed')::int as messages,
      (select count(*) from event_days where booking_request_id = $1)::int as days`,
    [inquiryId, conversationId],
  );
  assert.deepEqual(counts.rows[0], { briefs: 1, messages: 1, days: 3 });
  const quoted = await call(`${inquiry}/confirmation`, 200, owner);
  assert.deepEqual(quoted.brief.quotation.scope, savedScope);
  const customerView = await call(
    `/booking-requests/${inquiryId}`,
    200,
    customer,
  );
  assert.equal(customerView.bookingRequest.eventDays.length, 3);
  assert.doesNotMatch(
    JSON.stringify(customerView),
    /Private evidence|Private budget review|Private service note/,
  );
  state = confirmed;
  await save({ kind: "postpone_day", dayId: second.id });
  assert.equal(
    state.days.find((day) => day.id === second.id)?.status,
    "postponed",
  );
  assert.equal(
    state.days.find((day) => day.id === firstId)?.status,
    "scheduled",
  );
  await save({ kind: "cancel_booking" });
  assert.ok(state.days.every((day) => day.status === "cancelled"));
  const after = await call(`${inquiry}/confirmation`, 200, owner);
  assert.deepEqual(after.brief.quotation.scope, savedScope);
});

test("planning edits invalidate only affected checks and reject stale or foreign writes", async () => {
  const business = await organizer("Planning checks");
  const admin = await account(business, "admin");
  const outsider = await account(await organizer("Other business"), "admin");
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  const firstId = state.days[0]!.id;
  const day = {
    date: "2099-12-05",
    startsAt: "2099-12-05T14:00:00Z",
    endsAt: "2099-12-06T02:00:00Z",
    venueId: null,
    venueName: "Garden Hall",
    venueDetails: null,
    setup: "Indoor",
    services: [{ serviceId: null, name: "Photography", hours: 4, notes: null }],
  };
  async function save(action: InquiryWorkflowAction) {
    state = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        admin,
        actionPayload(state.revision, action, state.bookingRevision),
      ),
    );
    return state;
  }
  const request = actionPayload(
    state.revision,
    { kind: "save_day", dayId: firstId, day },
    state.bookingRevision,
  );
  const saved = await call(path, 200, admin, request);
  assert.deepEqual(await call(path, 200, admin, request), saved);
  state = inquiryWorkflowSchema.parse(saved);
  await save({
    kind: "save_day",
    dayId: null,
    day: { ...day, date: "2099-12-07", startsAt: null, endsAt: null },
  });
  const secondId = state.days.find((entry) => entry.id !== firstId)!.id;
  for (const id of [firstId, secondId]) {
    for (const group of [
      "date_and_crew",
      "venue_and_setup",
      "services",
    ] as const)
      await save({
        kind: "record_check",
        dayId: id,
        group,
        status: "works",
        note: null,
      });
  }
  await save({
    kind: "record_check",
    dayId: null,
    group: "budget",
    status: "works",
    note: null,
  });
  const before = state;
  await save({
    kind: "save_day",
    dayId: firstId,
    day: { ...day, services: [{ ...day.services[0]!, hours: 6 }] },
  });
  assert.equal(state.days.find((entry) => entry.id === firstId)?.id, firstId);
  assert.equal(
    state.checks.find(
      (check) => check.dayId === firstId && check.group === "services",
    )?.stale,
    true,
  );
  assert.equal(
    state.checks.find(
      (check) => check.dayId === firstId && check.group === "venue_and_setup",
    )?.stale,
    false,
  );
  assert.ok(
    state.checks
      .filter((check) => check.dayId === secondId)
      .every((check) => !check.stale),
  );
  await call(
    path,
    409,
    admin,
    actionPayload(
      before.revision,
      { kind: "remove_day", dayId: secondId },
      before.bookingRevision,
    ),
  );
  await call(
    path,
    404,
    outsider,
    actionPayload(
      state.revision,
      { kind: "remove_day", dayId: firstId },
      state.bookingRevision,
    ),
  );
  await call(
    path,
    409,
    admin,
    actionPayload(
      state.revision,
      { kind: "remove_day", dayId: randomUUID() },
      state.bookingRevision,
    ),
  );
  await save({ kind: "remove_day", dayId: secondId });
  assert.deepEqual(
    state.days.map((entry) => entry.id),
    [firstId],
  );
  assert.equal(state.days[0]?.endDate, "2099-12-06");
});
