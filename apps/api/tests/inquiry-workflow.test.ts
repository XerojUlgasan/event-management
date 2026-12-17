import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { nextBookingRevision } from "../src/data/booking-requests/booking-revision.js";
import {
  inquiryDayCheckGroups,
  inquiryWorkflowSchema,
  noInquiryPlanning,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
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

const plannedDay = {
  date: "2099-12-05",
  startsAt: "2099-12-05T10:00:00Z",
  endsAt: "2099-12-05T18:00:00Z",
  venueId: null,
  venueName: "Hilltop Pavilion",
  venueDetails: null,
  setup: null,
  services: [{ serviceId: null, name: "Photography", hours: 4, notes: null }],
};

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
  await save({ kind: "save_day", dayId: start.days[0]!.id, day: plannedDay });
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
  assert.deepEqual(workflow.details, {
    editedServiceDays: { [start.days[0]!.id]: false },
  });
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
  const planned = await call(
    path,
    200,
    admin,
    actionPayload(
      0,
      { kind: "save_day", dayId: state.days[0].id, day: plannedDay },
      state.bookingRevision,
    ),
  );
  const updated = await call(
    path,
    200,
    admin,
    actionPayload(
      planned.revision,
      {
        kind: "record_check",
        dayId: state.days[0].id,
        group: "venue_and_setup",
        status: "unchecked",
        note: null,
      },
      planned.bookingRevision,
    ),
  );
  assert.equal(updated.revision, 2);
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

test("customer time edits flag only previously checked date inputs, under the booking revision", async () => {
  const business = await organizer("Time entry");
  const admin = await account(business, "admin");
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  state = inquiryWorkflowSchema.parse(
    await call(
      path,
      200,
      admin,
      actionPayload(
        state.revision,
        { kind: "save_day", dayId: state.days[0]!.id, day: plannedDay },
        state.bookingRevision,
      ),
    ),
  );

  for (const { dayId, group } of state.checks.filter(({ dayId }) => dayId)) {
    state = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        admin,
        actionPayload(
          state.revision,
          {
            kind: "record_check",
            dayId,
            group,
            status: "works",
            note: null,
          },
          state.bookingRevision,
        ),
      ),
    );
  }

  const saved = await customerPatch(
    `${inquiryId}/requested-days/2099-12-05/times`,
    customer,
    {
      startsAt: "2099-12-05T11:00:00Z",
      endsAt: "2099-12-05T19:00:00Z",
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
  const path = workflowPath(inquiryId);
  let workflow = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  const dayId = workflow.days[0]!.id;
  async function save(action: InquiryWorkflowAction) {
    workflow = inquiryWorkflowSchema.parse(
      await call(
        path,
        200,
        owner,
        actionPayload(workflow.revision, action, workflow.bookingRevision),
      ),
    );
  }
  await save({ kind: "save_day", dayId, day: plannedDay });

  for (const group of inquiryDayCheckGroups)
    await save({
      kind: "record_check",
      dayId,
      group,
      status: "works",
      note: null,
    });

  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    owner,
  );
  const offer = {
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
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
  const issued = await call(`${inquiry}/confirmation`, 200, owner);
  const confirmation = {
    quotationId: quotation.id,
    budgetRevision: issued.budget.revision,
  };
  const reviewed = await call(`${inquiry}/confirmation/budget`, 200, owner, {
    ...confirmation,
    reviewed: true,
  });
  assert.equal(reviewed.canConfirm, true);
  const { preparation: replacement } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    owner,
  );
  const draftInput = {
    ...offer,
    expectedBookingUpdatedAt: replacement.expectedBookingUpdatedAt,
    expectedScopeRevision: replacement.expectedScopeRevision,
    expectedPricingRevision: replacement.expectedPricingRevision,
    currentOffer: replacement.currentOffer,
    revisionReason: "New delivery terms",
    terms: "Delivery access confirmed.",
  };
  const unchangedDraft = await call(`${inquiry}/quotations/draft`, 200, owner, {
    ...draftInput,
    revisionReason: "Review quoted terms",
    terms: " ",
  });
  const unchangedReview = await call(`${inquiry}/confirmation`, 200, owner);
  assert.deepEqual(unchangedReview.budget, reviewed.budget);
  assert.equal(unchangedReview.canConfirm, true);
  const { draft } = await call(`${inquiry}/quotations/draft`, 200, owner, {
    ...draftInput,
    expectedDraftRevision: unchangedDraft.draft.revision,
  });
  const pending = await call(`${inquiry}/confirmation`, 200, owner);
  assert.equal(pending.currentQuote, null);
  assert.equal(pending.budget.reviewed, false);
  const { quotation: replacementQuote } = await call(
    `${inquiry}/quotations/send`,
    200,
    owner,
    {
      ...draftInput,
      requestId: randomUUID(),
      expectedDraftRevision: draft.revision,
    },
  );
  const revised = await call(`${inquiry}/confirmation`, 200, owner);
  assert.equal(revised.currentQuote.id, replacementQuote.id);
  assert.equal(revised.budget.reviewed, false);
  assert.notEqual(revised.budget.revision, confirmation.budgetRevision);
  const revisedConfirmation = {
    quotationId: replacementQuote.id,
    budgetRevision: revised.budget.revision,
  };
  const rechecked = await call(`${inquiry}/confirmation/budget`, 200, owner, {
    ...revisedConfirmation,
    reviewed: true,
  });
  assert.equal(rechecked.canConfirm, true);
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
    currentOffer: {
      id: replacementQuote.id,
      updatedAt: replacementQuote.updatedAt,
    },
    revisionReason: "Updated scope",
  };
  await call(`${inquiry}/quotations/draft`, 409, owner, revision);
  await call(`${inquiry}/quotations/send`, 409, owner, {
    ...revision,
    requestId: randomUUID(),
  });
  await call(`${inquiry}/confirmation`, 409, owner, revisedConfirmation);
  await call(`${inquiry}/confirmation/budget`, 409, owner, {
    ...revisedConfirmation,
    reviewed: false,
  });
  const saved = await call(`${inquiry}/confirmation`, 200, owner);
  assert.equal(saved.canConfirm, false);
  assert.equal(saved.readOnly, true);
  assert.equal(saved.brief, null);
  assert.equal(saved.currentQuote.id, replacementQuote.id);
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
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
    expectedDraftRevision: null,
    packageId: preparation.packageId,
    currentOffer: null,
    revisionReason: null,
    items: [],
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
  const ruleSnapshot = {
    authority: "owner",
    evidencePrompt: "Agreement reference",
    revision: randomUUID(),
  };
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
  const handoff = await call(`${inquiry}/confirmation`, 200, owner);
  assert.equal(handoff.readOnly, true);
  assert.equal(handoff.brief.quotation.id, quotation.id);
  assert.equal(Object.hasOwn(handoff.brief, "evidence"), false);
  const historical = await db
    .selectFrom("inquiry_event_briefs")
    .select(["evidence", "rule_snapshot"])
    .where("booking_request_id", "=", inquiryId)
    .executeTakeFirstOrThrow();
  assert.equal(historical.evidence, "Agreement recorded");
  assert.deepEqual(historical.rule_snapshot, ruleSnapshot);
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
  const inquiryOnly = await account(business);
  const admin = await account(business, "admin");
  const venue = await db
    .insertInto("venues")
    .values({
      organizer_id: business,
      name: "Garden Hall",
      slug: "garden-hall",
      fixed_price_pesos: 7000,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const photo = await db
    .insertInto("services")
    .values({
      organizer_id: business,
      name: "Photography",
      slug: "photography",
      description: "Event coverage",
      hourly_rate_pesos: 500,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const plan = (date: string, service: string, hours: number) => ({
    date,
    startsAt: `${date}T06:00:00Z`,
    endsAt: `${date}T10:00:00Z`,
    venueId: venue.id,
    venueName: "Garden Hall",
    venueDetails: null,
    setup: "Indoor",
    services: [
      {
        serviceId: service === "Photography" ? photo.id : null,
        name: service,
        hours,
        notes: "Private service note",
      },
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
  await call(
    path,
    409,
    owner,
    actionPayload(
      state.revision,
      {
        kind: "record_check",
        dayId: null,
        group: "budget",
        expectedBudgetRevision: state.budgetRevision,
        status: "works",
        note: "Private budget review",
      },
      state.bookingRevision,
    ),
  );

  for (const day of state.days) {
    for (const group of inquiryDayCheckGroups) {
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

  const staleBudgetRevision = state.budgetRevision;
  const { bookingRequest } = await call(inquiry, 200, owner);
  await call(`${inquiry}/custom-package`, 200, owner, {
    name: "Reception",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 10000 },
    expectedBookingUpdatedAt: bookingRequest.updatedAt,
  });
  const current = (await call(inquiry, 200, owner)).bookingRequest;
  await call(`${inquiry}/addons`, 200, owner, {
    expectedBookingUpdatedAt: current.updatedAt,
    serviceId: photo.id,
    totalHours: 7,
    pricing: {
      hourlyRatePesos: 500,
      fixedPricePesos: null,
      includedHours: null,
    },
  });
  state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  await call(
    path,
    409,
    owner,
    actionPayload(
      state.revision,
      {
        kind: "record_check",
        dayId: null,
        group: "budget",
        status: "works",
        note: null,
        expectedBudgetRevision: staleBudgetRevision,
      },
      state.bookingRevision,
    ),
  );
  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    owner,
  );
  const { quotation } = await call(`${inquiry}/quotations/send`, 200, owner, {
    requestId: randomUUID(),
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
    expectedDraftRevision: null,
    packageId: preparation.packageId,
    currentOffer: null,
    revisionReason: null,
    items: [],
  });
  assert.equal(quotation.baseAmountMinor, 0);
  assert.equal(quotation.totalAmountMinor, 2460000);
  assert.equal(quotation.items.length, 5);
  assert.deepEqual(
    quotation.scope.days
      .slice(0, 2)
      .map((day: { venueId: string; services: { hours: number }[] }) => [
        day.venueId,
        day.services[0]!.hours,
      ]),
    [
      [venue.id, 4],
      [venue.id, 3],
    ],
  );
  assert.deepEqual(
    quotation.scope.days.map((day: { id: string }) => day.id).sort(),
    [...ids].sort(),
  );
  const originalScope = structuredClone(quotation.scope);
  const confirmationPath = `${inquiry}/confirmation`;
  const firstIssued = await call(confirmationPath, 200, admin);
  assert.equal(firstIssued.readOnly, false);
  assert.equal(firstIssued.dayCount, 3);
  assert.equal(firstIssued.currentQuote.id, quotation.id);
  assert.equal(
    firstIssued.budget.reviewed,
    false,
    "Issuing a quote leaves its budget review pending",
  );
  state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  await save({
    kind: "record_check",
    dayId: null,
    group: "budget",
    expectedBudgetRevision: state.budgetRevision,
    status: "works",
    note: "Private budget review",
  });
  const confirmation = {
    quotationId: quotation.id,
    budgetRevision: firstIssued.budget.revision,
  };
  const reviewed = await call(`${confirmationPath}/budget`, 200, admin, {
    ...confirmation,
    reviewed: true,
  });
  assert.equal(reviewed.budget.reviewed, true);
  assert.equal(reviewed.canConfirm, false);
  state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
  await call(confirmationPath, 403, inquiryOnly, confirmation);
  const beforeChanges = await call(path, 200, inquiryOnly);
  assert.equal(beforeChanges.canManageDays, false);
  assert.deepEqual(beforeChanges.checks, []);
  assert.deepEqual(beforeChanges.history, []);
  assert.doesNotMatch(
    JSON.stringify(beforeChanges),
    /Private service note|Private budget review/,
  );
  await call(confirmationPath, 409, admin, confirmation);

  const second = state.days.find((day) => day.date === "2099-12-21")!;

  const unaffectedChecks = () =>
    state.checks.filter(
      ({ dayId, group }) =>
        dayId !== null && !(dayId === second.id && group === "venue_and_setup"),
    );

  const otherChecks = unaffectedChecks();

  await save({
    kind: "save_day",
    dayId: second.id,
    day: {
      ...plan(second.date, "Photography", 3),
      venueId: null,
      venueName: "Replacement venue",
      services: [
        {
          ...plan(second.date, "Photography", 3).services[0]!,
          id: second.services[0]!.id,
        },
      ],
    },
  });
  assert.ok(
    state.checks.find(
      (check) => check.dayId === second.id && check.group === "venue_and_setup",
    )?.stale,
  );
  const changedVenue = await call(confirmationPath, 200, owner);
  assert.equal(changedVenue.currentQuote, null);
  assert.equal(changedVenue.budget.reviewed, false);
  assert.ok(
    changedVenue.blockers.some(
      ({ kind }: { kind: string }) => kind === "quote",
    ),
  );
  await call(`${confirmationPath}/budget`, 409, owner, {
    ...confirmation,
    reviewed: true,
  });
  assert.deepEqual(unaffectedChecks(), otherChecks);
  await save({
    kind: "record_check",
    dayId: second.id,
    group: "venue_and_setup",
    status: "works",
    note: null,
  });
  await call(confirmationPath, 409, owner, confirmation);

  const third = state.days.find((day) => day.date === "2099-12-22")!;

  await save({
    kind: "record_check",
    dayId: third.id,
    group: "services",
    status: "works",
    note: null,
  });
  await call(confirmationPath, 409, owner, confirmation);
  const revision = (await call(`${inquiry}/quotations/prepare`, 200, owner))
    .preparation;
  const revised = (
    await call(`${inquiry}/quotations/send`, 200, owner, {
      requestId: randomUUID(),
      expectedBookingUpdatedAt: revision.expectedBookingUpdatedAt,
      expectedPackageUpdatedAt: revision.expectedPackageUpdatedAt,
      expectedScopeRevision: revision.expectedScopeRevision,
      expectedPricingRevision: revision.expectedPricingRevision,
      expectedDraftRevision: null,
      packageId: revision.packageId,
      currentOffer: revision.currentOffer,
      revisionReason: "Replace the second venue",
      items: [],
    })
  ).quotation;
  assert.equal(revised.totalAmountMinor, quotation.totalAmountMinor - 700000);
  const savedScope = structuredClone(revised.scope);
  const history = await call(`${inquiry}/quotations`, 200, owner);
  assert.deepEqual(
    history.quotations.find((item: { id: string }) => item.id === quotation.id)
      .scope,
    originalScope,
  );
  const latest = await call(confirmationPath, 200, owner);
  assert.equal(latest.currentQuote.id, revised.id);
  assert.equal(latest.budget.reviewed, false);
  assert.notEqual(latest.budget.revision, confirmation.budgetRevision);
  assert.ok(
    latest.blockers.every(({ kind }: { kind: string }) => kind !== "day"),
  );
  const revisedConfirmation = {
    quotationId: revised.id,
    budgetRevision: latest.budget.revision,
  };
  await call(confirmationPath, 409, owner, revisedConfirmation);
  const ready = await call(`${confirmationPath}/budget`, 200, owner, {
    ...revisedConfirmation,
    reviewed: true,
  });
  assert.equal(ready.canConfirm, true);
  assert.deepEqual(ready.blockers, []);

  await pool.query(`
    CREATE FUNCTION reject_event_day_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'confirmation fixture delivery failure'; END $$;
    CREATE TRIGGER reject_event_day_confirmation BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.inquiry_milestone = 'booking_confirmed')
      EXECUTE FUNCTION reject_event_day_confirmation();
  `);

  try {
    const before = await call(path, 200, owner);
    await call(confirmationPath, 500, owner, revisedConfirmation);
    assert.deepEqual(await call(path, 200, owner), before);
    assert.equal((await call(confirmationPath, 200, owner)).brief, null);
  } finally {
    await pool.query(
      "DROP TRIGGER reject_event_day_confirmation ON messages; DROP FUNCTION reject_event_day_confirmation()",
    );
  }

  await call(confirmationPath, 200, owner, revisedConfirmation);
  await call(confirmationPath, 200, owner, revisedConfirmation);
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
  const quoted = await call(confirmationPath, 200, owner);
  assert.deepEqual(quoted.brief.quotation.scope, savedScope);
  assert.deepEqual(
    (await call(`${inquiry}/preparation`, 200, owner)).days
      .map(({ id }: { id: string }) => id)
      .sort(),
    [...ids].sort(),
  );
  const customerView = await call(
    `/booking-requests/${inquiryId}`,
    200,
    customer,
  );
  assert.equal(customerView.bookingRequest.eventDays.length, 3);
  assert.doesNotMatch(
    JSON.stringify(customerView),
    /Private budget review|Private service note/,
  );

  async function shareDay(dayId: string) {
    const { url } = await call(
      `${inquiry}/preparation/days/${dayId}/staff-link`,
      200,
      owner,
      { action: "create" },
    );

    return { Authorization: `Bearer ${new URL(url).hash.slice(1)}` };
  }

  const movingLink = await shareDay(second.id);
  const cancellingLink = await shareDay(third.id);
  await call("/staff-timeline", 200, movingLink);
  await call("/staff-timeline", 200, cancellingLink);

  state = confirmed;
  await save({ kind: "postpone_day", dayId: second.id });
  await call("/staff-timeline", 404, movingLink);
  assert.equal(
    state.days.find((day) => day.id === second.id)?.status,
    "postponed",
  );
  assert.equal(
    state.days.find((day) => day.id === firstId)?.status,
    "scheduled",
  );
  const verified = { status: "works", note: null } as const;
  await call(path, 400, owner, {
    ...actionPayload(
      state.revision,
      { kind: "postpone_day", dayId: second.id },
      state.bookingRevision,
    ),
    action: {
      kind: "move_day",
      dayId: second.id,
      day: plan("2099-12-23", "Photography", 3),
      checks: { date_and_crew: null, venue_and_setup: null, services: null },
    },
  });
  await save({
    kind: "move_day",
    dayId: second.id,
    day: plan("2099-12-23", "Photography", 3),
    checks: {
      date_and_crew: verified,
      venue_and_setup: verified,
      services: verified,
    },
  });

  const moved = state.days.find((day) => day.id === second.id)!;

  assert.equal(moved.status, "moved");
  assert.equal(
    state.days.find((day) => day.id === moved.replacementEventDayId)?.status,
    "scheduled",
  );
  await call("/staff-timeline", 404, movingLink);
  const movedPreparation = await call(`${inquiry}/preparation`, 200, owner);
  assert.equal(
    movedPreparation.days.find(
      (day: { id: string }) => day.id === moved.replacementEventDayId,
    )?.hasStaffLink,
    false,
  );
  const replacementLink = await shareDay(moved.replacementEventDayId!);
  const replacementTimeline = await call(
    "/staff-timeline",
    200,
    replacementLink,
  );
  assert.equal(replacementTimeline.day, "2099-12-23");
  await save({ kind: "cancel_day", dayId: third.id });
  await call("/staff-timeline", 404, cancellingLink);
  await call("/staff-timeline", 200, replacementLink);
  assert.equal(
    state.days.find((day) => day.id === firstId)?.status,
    "scheduled",
  );
  await save({ kind: "postpone_day", dayId: firstId });
  await save({
    kind: "cancel_booking",
    reason: "The client cancelled the booking",
  });
  assert.equal(state.terminalState, "cancelled");
  await call("/staff-timeline", 404, replacementLink);
  assert.ok(
    state.days.every((day) =>
      day.id === second.id
        ? day.status === "moved"
        : day.status === "cancelled",
    ),
  );
  const cancelled = (
    await call(`/booking-requests/${inquiryId}`, 200, customer)
  ).bookingRequest;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(
    cancelled.eventDays.find((day: { id: string }) => day.id === second.id)
      .replacementEventDayId,
    moved.replacementEventDayId,
  );
  await call(`${inquiry}/preparation`, 404, owner);
  const after = await call(confirmationPath, 200, owner);
  assert.deepEqual(after.brief.quotation.scope, savedScope);
  assert.equal(
    after.brief.days.find(({ id }: { id: string }) => id === second.id)?.status,
    "moved",
  );
  assert.equal(
    after.brief.days.find(({ id }: { id: string }) => id === third.id)?.status,
    "cancelled",
  );
  assert.equal(after.budget.reviewed, true);
  assert.equal(after.budget.revision, revisedConfirmation.budgetRevision);
});

test("intake with a generic venue need leaves planning and quotes empty", async () => {
  const business = await organizer("Empty planning scope");
  const admin = await account(business, "admin");
  const customer = await account();
  const { inquiryId } = await call(
    `/organizers/${business}/inquiries`,
    201,
    customer,
    {
      submissionKey: randomUUID(),
      eventType: "Wedding",
      contactName: "Ana Luna",
      phoneNumber: "09171234567",
      timeZone: "Asia/Manila",
      requestedDays: [{ date: plannedDay.date }],
      venueMode: "need_venue",
    },
  );
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  const agreement = await call(
    path,
    200,
    admin,
    actionPayload(
      state.revision,
      { kind: "record_agreement", scope: { packageName: "A free-text label" } },
      state.bookingRevision,
    ),
  );
  state = inquiryWorkflowSchema.parse(agreement);
  assert.equal(state.planningAvailable, false);
  assert.deepEqual(state.checks, []);
  assert.equal(state.history[0]?.summary, "Agreed details updated");

  const denied = await call(
    path,
    409,
    admin,
    actionPayload(
      state.revision,
      {
        kind: "record_check",
        dayId: state.days[0]!.id,
        group: "date_and_crew",
        status: "unchecked",
        note: null,
      },
      state.bookingRevision,
    ),
  );
  assert.equal(denied.error, noInquiryPlanning);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  const unpreparable = await call(`${inquiry}/quotations/prepare`, 409, admin);
  assert.equal(unpreparable.error, noInquiryPlanning);
  const confirmation = await call(`${inquiry}/confirmation`, 200, admin);
  assert.deepEqual(confirmation.blockers, [
    { kind: "planning", message: noInquiryPlanning },
  ]);
  assert.equal(confirmation.canConfirm, false);
});

test("a venue-only quote can confirm and move with exactly its two checks", async () => {
  const business = await organizer("Venue events");
  const admin = await account(business, "admin");
  const { inquiryId } = await submitInquiry(business, await account());
  const path = workflowPath(inquiryId);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  const dayId = state.days[0]!.id;
  async function save(action: InquiryWorkflowAction, status = 200) {
    const result = await call(
      path,
      status,
      admin,
      actionPayload(state.revision, action, state.bookingRevision),
    );

    if (status === 200) state = inquiryWorkflowSchema.parse(result);

    return result;
  }

  const day = { ...plannedDay, services: [] };
  await save({ kind: "save_day", dayId, day });
  const groups = ["date_and_crew", "venue_and_setup"] as const;
  assert.deepEqual(
    state.checks
      .filter((check) => check.dayId === dayId)
      .map(({ group }) => group),
    [...groups],
  );
  await save(
    {
      kind: "record_check",
      dayId,
      group: "services",
      status: "unchecked",
      note: null,
    },
    409,
  );

  for (const group of groups)
    await save({
      kind: "record_check",
      dayId,
      group,
      status: "works",
      note: null,
    });

  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    admin,
  );
  assert.equal(preparation.baseAmountMinor, 0);
  assert.deepEqual(preparation.dayBlockers, {});
  const { quotation } = await call(`${inquiry}/quotations/send`, 200, admin, {
    requestId: randomUUID(),
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedPackageUpdatedAt: null,
    packageId: null,
    currentOffer: null,
    revisionReason: null,
    items: [
      {
        id: randomUUID(),
        direction: "add",
        kind: "addition",
        description: "Venue hire",
        amountMinor: 50000,
        serviceId: null,
        eventDayId: dayId,
      },
    ],
  });
  const issued = await call(`${inquiry}/confirmation`, 200, admin);
  const confirmation = {
    quotationId: quotation.id,
    budgetRevision: issued.budget.revision,
  };
  await call(`${inquiry}/confirmation`, 409, admin, confirmation);
  await call(`${inquiry}/confirmation/budget`, 200, admin, {
    ...confirmation,
    reviewed: true,
  });
  const confirmed = await call(
    `${inquiry}/confirmation`,
    200,
    admin,
    confirmation,
  );
  assert.equal(confirmed.brief.days[0].status, "scheduled");
  state = inquiryWorkflowSchema.parse(await call(path, 200, admin));

  const check = { status: "works", note: null } as const;
  const move = {
    kind: "move_day",
    dayId,
    day: {
      ...day,
      date: "2099-12-08",
      startsAt: "2099-12-08T10:00:00Z",
      endsAt: "2099-12-08T13:00:00Z",
    },
    checks: { date_and_crew: check, venue_and_setup: check },
  } as const;
  await save({ ...move, checks: { date_and_crew: check } }, 409);
  await save({ ...move, checks: { ...move.checks, services: check } }, 409);
  await save(move);

  const fresh = inquiryWorkflowSchema.parse(await call(path, 200, admin));

  const replacement = fresh.days.find(({ status }) => status === "scheduled")!;

  assert.equal(replacement.date, move.day.date);
  assert.equal(
    fresh.days.find(({ id }) => id === dayId)?.replacementEventDayId,
    replacement.id,
  );

  const replacementChecks = fresh.checks.filter(
    (entry) => entry.dayId === replacement.id,
  );

  assert.deepEqual(
    replacementChecks.map(({ group }) => group),
    [...groups],
  );
  assert.ok(
    replacementChecks.every(
      ({ status, stale }) => status === "works" && !stale,
    ),
  );
});

test("removing an outside venue leaves a package-only day ready to quote, confirm and move", async () => {
  const business = await organizer("Package planning");
  const admin = await account(business, "admin");
  const outsider = await account(
    await organizer("Unrelated business"),
    "admin",
  );
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const path = workflowPath(inquiryId);
  const inquiry = `${operations}/inquiries/${inquiryId}`;
  const { bookingRequest } = await call(inquiry, 200, admin);
  await call(`${inquiry}/custom-package`, 200, admin, {
    name: "Wedding package",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 19800000 },
    expectedBookingUpdatedAt: bookingRequest.updatedAt,
  });

  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  const dayId = state.days[0]!.id;
  const original = state.submittedScope;
  assert.equal(original.venue, "Hilltop Pavilion");

  async function save(action: InquiryWorkflowAction, status = 200) {
    const result = await call(
      path,
      status,
      admin,
      actionPayload(state.revision, action, state.bookingRevision),
    );

    if (status === 200) state = inquiryWorkflowSchema.parse(result);
  }

  const assigned = { ...plannedDay, services: [] };
  await save({ kind: "save_day", dayId, day: assigned });
  await save({
    kind: "record_check",
    dayId,
    group: "venue_and_setup",
    status: "works",
    note: "Private venue review",
  });
  await save({
    kind: "record_check",
    dayId,
    group: "date_and_crew",
    status: "works",
    note: null,
  });
  const removed = { ...assigned, venueName: null };
  const beforeRemoval = state;
  await save({ kind: "save_day", dayId, day: removed });
  const removalState = state;
  assert.deepEqual(await call(path, 200, admin), removalState);
  assert.deepEqual(state.submittedScope, original);
  assert.deepEqual(
    state.checks.map(({ group, status, stale }) => [group, status, stale]),
    [
      ["date_and_crew", "works", false],
      ["budget", "unchecked", false],
    ],
  );
  await call(
    path,
    409,
    admin,
    actionPayload(
      beforeRemoval.revision,
      { kind: "save_day", dayId, day: assigned },
      beforeRemoval.bookingRevision,
    ),
  );
  await call(
    path,
    404,
    outsider,
    actionPayload(
      state.revision,
      { kind: "save_day", dayId, day: assigned },
      state.bookingRevision,
    ),
  );

  for (const group of ["venue_and_setup", "services"] as const)
    for (const status of ["works", "issue", "unchecked"] as const)
      await save(
        { kind: "record_check", dayId, group, status, note: null },
        409,
      );

  assert.deepEqual(await call(path, 200, admin), removalState);
  assert.equal(
    (await call(`${inquiry}/quotations`, 200, admin)).quotations.length,
    0,
  );

  await save({ kind: "save_day", dayId, day: assigned });
  assert.equal(
    state.checks.find(({ group }) => group === "venue_and_setup")?.stale,
    true,
  );
  assert.ok(state.history.some(({ note }) => note === "Private venue review"));
  await save({ kind: "save_day", dayId, day: removed });

  const { preparation } = await call(
    `${inquiry}/quotations/prepare`,
    200,
    admin,
  );
  assert.deepEqual(preparation.dayBlockers, {});
  assert.deepEqual(preparation.blockers, []);
  const offer = {
    expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
    expectedScopeRevision: preparation.expectedScopeRevision,
    expectedPricingRevision: preparation.expectedPricingRevision,
    expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
    expectedDraftRevision: null,
    packageId: preparation.packageId,
    currentOffer: null,
    revisionReason: null,
    items: [],
  };
  const { draft } = await call(
    `${inquiry}/quotations/draft`,
    200,
    admin,
    offer,
  );
  const reloaded = await call(`${inquiry}/quotations/prepare`, 200, admin);
  assert.equal(reloaded.preparation.draft.revision, draft.revision);
  const { quotation } = await call(`${inquiry}/quotations/send`, 200, admin, {
    ...offer,
    requestId: randomUUID(),
    expectedDraftRevision: draft.revision,
  });
  assert.equal(quotation.totalAmountMinor, 19800000);
  assert.equal(quotation.scope.days[0].venueName, null);
  assert.deepEqual(quotation.scope.days[0].services, []);
  const customerQuotes = await call(
    `/booking-requests/${inquiryId}/quotations`,
    200,
    customer,
  );
  assert.deepEqual(customerQuotes.quotations[0].scope, quotation.scope);
  assert.equal(customerQuotes.quotations[0].totalAmountMinor, 19800000);
  state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  assert.equal(state.days[0]!.status, "requested");

  const confirmationPath = `${inquiry}/confirmation`;
  const issued = await call(confirmationPath, 200, admin);
  assert.equal(issued.currentQuote.id, quotation.id);
  assert.deepEqual(issued.blockers, []);
  assert.equal(issued.budget.reviewed, false);
  assert.equal(issued.canConfirm, false);
  const confirmation = {
    quotationId: quotation.id,
    budgetRevision: issued.budget.revision,
  };
  await call(confirmationPath, 409, admin, confirmation);
  await call(`${confirmationPath}/budget`, 200, admin, {
    ...confirmation,
    reviewed: true,
  });
  const confirmed = await call(confirmationPath, 200, admin, confirmation);
  assert.equal(confirmed.brief.days[0].status, "scheduled");
  state = inquiryWorkflowSchema.parse(await call(path, 200, admin));

  const check = { status: "works", note: null } as const;
  const move = {
    kind: "move_day",
    dayId,
    day: {
      ...removed,
      date: "2099-12-08",
      startsAt: "2099-12-08T10:00:00Z",
      endsAt: "2099-12-08T13:00:00Z",
    },
    checks: { date_and_crew: check },
  } as const;
  await save(
    { ...move, checks: { ...move.checks, venue_and_setup: check } },
    409,
  );
  await save(move);
  const fresh = inquiryWorkflowSchema.parse(await call(path, 200, admin));

  const replacement = fresh.days.find(({ status }) => status === "scheduled")!;

  assert.equal(replacement.date, move.day.date);
  assert.equal(
    fresh.days.find(({ id }) => id === dayId)?.replacementEventDayId,
    replacement.id,
  );
  assert.deepEqual(
    fresh.checks
      .filter((entry) => entry.dayId === replacement.id)
      .map(({ group, status, stale }) => [group, status, stale]),
    [["date_and_crew", "works", false]],
  );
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
    day: {
      ...day,
      date: "2099-12-07",
      startsAt: "2099-12-07T08:00:00Z",
      endsAt: "2099-12-07T10:00:00Z",
    },
  });

  const secondId = state.days.find((entry) => entry.id !== firstId)!.id;

  for (const id of [firstId, secondId]) {
    for (const group of inquiryDayCheckGroups)
      await save({
        kind: "record_check",
        dayId: id,
        group,
        status: "works",
        note: null,
      });
  }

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
    404,
    admin,
    actionPayload(
      state.revision,
      { kind: "remove_day", dayId: randomUUID() },
      state.bookingRevision,
    ),
  );
  const incompletePlans = [
    {
      day: { ...day, startsAt: null },
      message: /start/i,
      blocked: inquiryDayCheckGroups,
    },
    {
      day: { ...day, endsAt: null },
      message: /end/i,
      blocked: inquiryDayCheckGroups,
    },
    { day: { ...day, venueName: null }, blocked: ["venue_and_setup"] as const },
    { day: { ...day, services: [] }, blocked: ["services"] as const },
  ];

  const invalidTimes = await call(
    path,
    400,
    admin,
    actionPayload(
      state.revision,
      {
        kind: "save_day",
        dayId: firstId,
        day: { ...day, startsAt: day.endsAt },
      },
      state.bookingRevision,
    ),
  );
  assert.match(invalidTimes.error, /end must be after start/i);

  for (const { day: incomplete, message, blocked } of incompletePlans) {
    await save({ kind: "save_day", dayId: firstId, day: incomplete });
    const confirmation = await call(
      `${operations}/inquiries/${inquiryId}/confirmation`,
      200,
      admin,
    );
    assert.equal(confirmation.canConfirm, false);

    if (message) {
      assert.ok(
        confirmation.blockers.some(
          (blocker: {
            kind: string;
            dayId?: string;
            date?: string;
            message: string;
          }) =>
            blocker.kind === "day" &&
            blocker.dayId === firstId &&
            blocker.date === day.date &&
            message.test(blocker.message),
        ),
      );
    }

    const applicable = state.checks.filter(({ dayId }) => dayId === firstId);

    for (const group of inquiryDayCheckGroups) {
      const denied = blocked.some((candidate) => candidate === group);

      assert.equal(
        applicable.some((check) => check.group === group),
        !!message || !denied,
      );

      for (const status of ["works", "issue", "unchecked"] as const) {
        if (denied)
          await call(
            path,
            409,
            admin,
            actionPayload(
              state.revision,
              {
                kind: "record_check",
                dayId: firstId,
                group,
                status,
                note: null,
              },
              state.bookingRevision,
            ),
          );
      }

      if (!denied)
        await save({
          kind: "record_check",
          dayId: firstId,
          group,
          status: "works",
          note: null,
        });
    }

    assert.deepEqual(
      inquiryWorkflowSchema.parse(await call(path, 200, admin)),
      state,
    );
  }

  await save({
    kind: "record_check",
    dayId: firstId,
    group: "date_and_crew",
    status: "unchecked",
    note: null,
  });
  assert.equal(
    state.checks.find(
      (check) => check.dayId === firstId && check.group === "date_and_crew",
    )?.status,
    "unchecked",
  );
  await save({ kind: "remove_day", dayId: secondId });
  assert.deepEqual(
    state.days.map((entry) => entry.id),
    [firstId],
  );
  assert.equal(state.days[0]?.endDate, "2099-12-06");
});

test("flexible requests, alternative dates and incomplete times block confirmation while overlaps remain available", async () => {
  const business = await organizer("Flexible events");
  const owner = await account(business, "admin");
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("organizer_id", "=", business)
    .execute();
  const customer = await account();
  const date = "2099-12-30";
  const plan = {
    date,
    startsAt: `${date}T15:00:00Z`,
    endsAt: `${date}T17:00:00Z`,
    venueId: null,
    venueName: "Garden hall",
    venueDetails: null,
    setup: "Indoor",
    services: plannedDay.services,
  };

  const scheduled = [];

  for (const flexible of [true, false]) {
    const { inquiryId } = await call(
      `/organizers/${business}/inquiries`,
      201,
      customer,
      {
        submissionKey: randomUUID(),
        eventType: "Workshop",
        contactName: "Avery",
        phoneNumber: "09171234567",
        timeZone: "Asia/Manila",
        requestedDays: [],
        dateFlexible: true,
      },
    );
    const path = workflowPath(inquiryId);
    const inquiry = `${operations}/inquiries/${inquiryId}`;
    let state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
    async function save(action: InquiryWorkflowAction) {
      state = inquiryWorkflowSchema.parse(
        await call(
          path,
          200,
          owner,
          actionPayload(state.revision, action, state.bookingRevision),
        ),
      );
    }
    await call(`${inquiry}/custom-package`, 200, owner, {
      name: "Workshop",
      maxGuests: 100,
      price: { kind: "fixed", currency: "PHP", amountMinor: 50000 },
      expectedBookingUpdatedAt: state.bookingRevision,
    });
    state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
    const confirmationPath = `${inquiry}/confirmation`;
    const empty = await call(confirmationPath, 200, owner);
    assert.equal(empty.dayCount, 0);
    assert.equal(empty.currentQuote, null);
    assert.ok(
      empty.blockers.some(
        ({ kind, message }: { kind: string; message: string }) =>
          kind === "planning" && /event day/i.test(message),
      ),
    );
    assert.ok(
      empty.blockers.some(({ kind }: { kind: string }) => kind === "quote"),
    );

    async function issue(expected = 200) {
      const { preparation } = await call(
        `${inquiry}/quotations/prepare`,
        200,
        owner,
      );

      if (expected === 409)
        assert.match(preparation.blockers[0], /alternative dates/i);

      return call(`${inquiry}/quotations/send`, expected, owner, {
        requestId: randomUUID(),
        expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
        expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
        expectedScopeRevision: preparation.expectedScopeRevision,
        expectedPricingRevision: preparation.expectedPricingRevision,
        expectedDraftRevision: null,
        packageId: preparation.packageId,
        currentOffer: preparation.currentOffer,
        revisionReason: preparation.currentOffer ? "Complete the plan" : null,
        items: [],
      });
    }

    async function confirm(status: number, quotationId: string) {
      const confirmation = await call(confirmationPath, 200, owner);

      return call(confirmationPath, status, owner, {
        quotationId,
        budgetRevision: confirmation.budget.revision,
      });
    }

    if (flexible) {
      const noDates = (await issue()).quotation;
      await confirm(409, noDates.id);
    }

    await save({ kind: "save_day", dayId: null, day: plan });

    if (flexible) {
      await save({
        kind: "save_day",
        dayId: null,
        day: { ...plan, date: "2099-12-31", startsAt: null, endsAt: null },
      });
      const incomplete = (await issue()).quotation;
      await confirm(409, incomplete.id);
      await save({ kind: "set_date_options", datesAreAlternatives: true });
      const alternatives = await call(confirmationPath, 200, owner);
      assert.ok(
        alternatives.blockers.some(
          ({ kind, message }: { kind: string; message: string }) =>
            kind === "planning" && /alternative dates/i.test(message),
        ),
      );
      assert.match((await issue(409)).error, /alternative dates/i);
      await save({ kind: "remove_day", dayId: state.days[1]!.id });
      await save({ kind: "set_date_options", datesAreAlternatives: false });
    }

    const dayId = state.days[0]!.id;

    for (const group of inquiryDayCheckGroups)
      await save({
        kind: "record_check",
        dayId,
        group,
        status: "works",
        note: null,
      });

    const current = (await issue()).quotation;
    assert.equal(current.scope.days[0].endDate, "2099-12-31");
    state = inquiryWorkflowSchema.parse(await call(path, 200, owner));
    await save({
      kind: "record_check",
      dayId: null,
      group: "budget",
      expectedBudgetRevision: state.budgetRevision,
      status: "works",
      note: null,
    });
    assert.equal(
      (await call(confirmationPath, 200, owner)).budget.reviewed,
      true,
    );
    await confirm(200, current.id);
    scheduled.push(inquiryId);
  }

  const persisted = await pool.query(
    "SELECT status, starts_at, ends_at, venue_name FROM event_days WHERE booking_request_id = ANY($1::uuid[]) ORDER BY id",
    [scheduled],
  );
  assert.equal(persisted.rowCount, 2);
  assert.equal(persisted.rows[0].status, "scheduled");
  assert.deepEqual(persisted.rows[0], persisted.rows[1]);
});

test("daily planning keeps no-ops, reviews and selections scoped to their day", async () => {
  const business = await organizer("Daily planning");
  const foreignBusiness = await organizer("Foreign planning");
  const manager = await account(business, "admin");
  const customer = await account();
  const userFor = async (headers: Record<string, string>) => {
    const token = headers.Cookie!.slice("em_session=".length);
    return (
      await db
        .selectFrom("sessions")
        .select("user_id")
        .where("token_hash", "=", hashSessionToken(token))
        .executeTakeFirstOrThrow()
    ).user_id;
  };
  const actor = await userFor(manager);
  const customerId = await userFor(customer);
  const {
    rows: [booking],
  } = await pool.query<{ id: string }>(
    `insert into booking_requests (organizer_id, customer_id, event_type, time_zone, contact_name, phone_number, submitted_at)
     values ($1, $2, 'Wedding', 'Asia/Manila', 'Client', '+639171234567', now()) returning id`,
    [business, customerId],
  );
  await recordSubmissionAudit(pool, booking!.id);
  const { rows: days } = await pool.query<{ id: string; event_date: Date }>(
    `insert into event_days (booking_request_id, event_date, guest_count)
     values ($1, '2099-12-05', 30), ($1, '2099-12-06', 60) returning id, event_date`,
    [booking!.id],
  );
  const [first, second] = days;
  await pool.query(
    "update event_days set notes = 'PRIVATE_DAY_NOTE' where id = $1",
    [first!.id],
  );
  const service = await db
    .insertInto("services")
    .values({
      organizer_id: business,
      slug: randomUUID(),
      name: "DJ",
      description: "Music",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("event_days_services")
    .values({
      event_day_id: first!.id,
      service_id: service.id,
      added_by: "customer",
      notes: "PRIVATE_SERVICE_NOTE",
      requested_hours: 4,
    })
    .execute();
  const { rows: venues } = await pool.query<{ id: string; name: string }>(
    `insert into venues (organizer_id, name, slug, fixed_price_pesos, published_at)
     values ($1, 'Garden', $3, 15000, now()), ($1, 'Ballroom', $4, 25000, now()), ($2, 'Foreign', $5, 5000, now()) returning id, name`,
    [business, foreignBusiness, randomUUID(), randomUUID(), randomUUID()],
  );
  const [garden, ballroom, foreign] = venues;
  await pool.query(
    `insert into event_days_venue (event_day_id, venue_id, added_by) values ($1, $2, 'customer'), ($3, $2, 'customer')`,
    [first!.id, garden!.id, second!.id],
  );
  const { rows: quotes } = await pool.query<{ id: string }>(
    `insert into event_days_quotations (event_day_id, version, created_by)
     values ($1, 1, $3), ($2, 1, $3) returning id`,
    [first!.id, second!.id, actor],
  );
  await pool.query(
    "update event_days_quotations set status = 'sent', sent_at = now() where id = $1",
    [quotes[0]!.id],
  );
  const path = workflowPath(booking!.id);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, manager));
  assert.equal(state.days[0]?.notes, "PRIVATE_DAY_NOTE");
  assert.equal(state.days[0]?.services[0]?.notes, "PRIVATE_SERVICE_NOTE");
  const ownerRead = await call(
    `/booking-requests/${booking!.id}`,
    200,
    customer,
  );
  assert.equal(ownerRead.bookingRequest.eventDays[0].notes, null);
  assert.equal(ownerRead.bookingRequest.eventDays[0].services[0].notes, null);
  const customerList = await call("/booking-requests/mine", 200, customer);
  assert.equal(customerList.bookingRequests[0].eventDays[0].notes, null);
  assert.equal(
    customerList.bookingRequests[0].eventDays[0].services[0].notes,
    null,
  );
  const plan = (id: string, venueId: string) => {
    const day = state.days.find((entry) => entry.id === id)!;
    return {
      date: day.date,
      startsAt: day.startsAt,
      endsAt: day.endsAt,
      guestCount: day.guestCount,
      venueId,
      packageId: day.packageId,
      setup: day.setup,
      notes: day.notes,
      services: day.services.map(({ serviceId, requestedHours, notes }) => ({
        serviceId,
        ...(requestedHours != null && { requestedHours }),
        ...(notes != null && { notes }),
      })),
    };
  };
  const save = (id: string, venueId: string) =>
    actionPayload(
      state.revision,
      { kind: "save_day", eventDayId: id, day: plan(id, venueId) },
      state.bookingRevision,
    );
  const before = await pool.query(
    `select updated_at from event_days where id = $1`,
    [first!.id],
  );
  state = inquiryWorkflowSchema.parse(
    await call(path, 200, manager, save(first!.id, garden!.id)),
  );
  assert.equal(state.revision, 0);
  assert.deepEqual(
    (
      await pool.query(`select updated_at from event_days where id = $1`, [
        first!.id,
      ])
    ).rows,
    before.rows,
  );
  await call(path, 404, manager, save(first!.id, foreign!.id));
  const siblingPlan = { ...plan(second!.id, garden!.id), guestCount: 61 };
  state = inquiryWorkflowSchema.parse(
    await call(
      path,
      200,
      manager,
      actionPayload(
        state.revision,
        { kind: "save_day", eventDayId: second!.id, day: siblingPlan },
        state.bookingRevision,
      ),
    ),
  );
  const retainedOrigin = await pool.query(
    `select added_by from event_days_venue where event_day_id = $1`,
    [second!.id],
  );
  assert.equal(retainedOrigin.rows[0].added_by, "customer");
  assert.equal(
    (await pool.query(`select id from event_days_quotation_reviews`)).rowCount,
    0,
  );
  state = inquiryWorkflowSchema.parse(
    await call(path, 200, manager, save(first!.id, ballroom!.id)),
  );
  const reviews = await pool.query(
    `select quotation_id, change_type, previous_snapshot, current_snapshot, status from event_days_quotation_reviews order by created_at`,
  );
  assert.deepEqual(reviews.rows, [
    {
      quotation_id: quotes[0]!.id,
      change_type: "venue",
      previous_snapshot: {
        id: garden!.id,
        name: "Garden",
        fixedPricePesos: 15000,
      },
      current_snapshot: {
        id: ballroom!.id,
        name: "Ballroom",
        fixedPricePesos: 25000,
      },
      status: "pending",
    },
  ]);
  assert.equal(
    state.days.find((day) => day.id === second!.id)?.venueId,
    garden!.id,
  );
  state = inquiryWorkflowSchema.parse(
    await call(path, 200, manager, save(second!.id, ballroom!.id)),
  );
  assert.equal(
    (await pool.query(`select id from event_days_quotation_reviews`)).rowCount,
    1,
  );
  const origin = await pool.query(
    `select event_day_id, added_by from event_days_venue where event_day_id in ($1, $2) order by event_day_id`,
    [first!.id, second!.id],
  );
  assert.ok(origin.rows.every((row) => row.added_by === "organizer"));
});
