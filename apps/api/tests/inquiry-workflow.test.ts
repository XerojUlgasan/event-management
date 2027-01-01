import {
  insertVenueFixture,
  insertDayVenueFixture,
  insertServiceFixture,
  insertDayServiceFixture,
} from "./helpers/catalog-versions.js";
import { recordSubmissionAudit } from "./helpers/submitted-inquiry.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { nextBookingRevision } from "../src/data/booking-requests/booking-revision.js";
import {
  type EventDayPlan,
  type InquiryWorkflow,
  inquiryWorkflowSchema,
  noInquiryPlanning,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { OrganizerInquiryInput } from "@event-management/contracts/organizer-inquiry";
import {
  quotationPreparationSchema,
  bookingQuotationSchema,
} from "@event-management/contracts/quotations";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import { hashSessionToken } from "../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { activateOrganizerSubscription } from "./helpers/activate-organizer-subscription.js";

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
  await activateOrganizerSubscription(pool, id);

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

const inquiryCustomers = new Map<string, Record<string, string>>();

async function submitInquiry(
  organizerId: string,
  customer: Record<string, string>,
  requestedDays?: OrganizerInquiryInput["requestedDays"],
) {
  // Submission needs a package, venue, or service on every day.
  const days = requestedDays ?? [
    {
      date: "2099-12-05",
      guestCount: 22,
      venueId: (await venue(organizerId)).id,
    },
  ];

  const result = (await call(
    `/organizers/${organizerId}/inquiries`,
    201,
    customer,
    {
      submissionKey: randomUUID(),
      eventType: "Wedding",
      contactName: "Ana Luna",
      phoneNumber: "+63 917 123 4567",
      timeZone: "Asia/Manila",
      requestedDays: days.map((day) => ({ guestCount: 22, ...day })),
    },
  )) as { inquiryId: string; conversationId: string };

  inquiryCustomers.set(result.inquiryId, customer);

  return result;
}

const operations = "/organizer-operations";

const inquiryPath = (id: string) => `${operations}/inquiries/${id}`;

const workflowPath = (id: string) => `${inquiryPath(id)}/workflow`;

type NeutralDayPlan = Extract<
  EventDayPlan,
  { venueKind?: "included" | "separate" | "none" }
>;

function plannedDay(
  day: BookingEventDay,
  input: Partial<NeutralDayPlan> = {},
): NeutralDayPlan {
  return {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    venueId: day.venueId,
    packageId: day.packageId,
    setup: day.setup,
    notes: day.notes,
    services: day.services.map(({ serviceId, requestedHours, notes }) => ({
      serviceId,
      ...(requestedHours !== null && { requestedHours }),
      ...(notes !== null && { notes }),
    })),
    ...input,
  };
}

async function venue(
  organizerId: string,
  name = "Hilltop Pavilion",
  price = 15000,
) {
  return insertVenueFixture(db, {
    organizer_id: organizerId,
    slug: randomUUID(),
    name,
    fixed_price_pesos: price,
    included_minutes: 480,
    published_at: new Date(),
  });
}

async function catalogService(organizerId: string) {
  return insertServiceFixture(db, {
    organizer_id: organizerId,
    slug: randomUUID(),
    name: "Photography",
    description: "Photo coverage",
    pricing_mode: "base_excess",
    base_price_minor: 500000,
    included_minutes: 240,
    extra_hour_rate_minor: 50000,
    published_at: new Date(),
  });
}

async function readWorkflow(id: string, member: Record<string, string>) {
  return inquiryWorkflowSchema.parse(await call(workflowPath(id), 200, member));
}

async function changeWorkflow(
  id: string,
  member: Record<string, string>,
  state: InquiryWorkflow,
  action: InquiryWorkflowAction,
) {
  return inquiryWorkflowSchema.parse(
    await call(
      workflowPath(id),
      200,
      member,
      actionPayload(state.revision, action, state.bookingRevision),
    ),
  );
}

async function confirmRequestedDay(
  id: string,
  member: Record<string, string>,
  state: InquiryWorkflow,
  eventDayId: string,
) {
  return changeWorkflow(id, member, state, { kind: "confirm_day", eventDayId });
}

function evening(date: string) {
  return { startsAt: `${date}T10:00:00Z`, endsAt: `${date}T18:00:00Z` };
}

async function prepare(
  id: string,
  eventDayId: string,
  member: Record<string, string>,
) {
  const { preparation } = await call(
    `${inquiryPath(id)}/quotations/prepare?eventDayId=${eventDayId}`,
    200,
    member,
  );

  return quotationPreparationSchema.parse(preparation);
}

async function confirmation(id: string, member: Record<string, string>) {
  return confirmationStateSchema.parse(
    await call(`${inquiryPath(id)}/confirmation`, 200, member),
  );
}

async function draftInput(
  id: string,
  eventDayId: string,
  member: Record<string, string>,
  revisionReason: string | null = null,
) {
  const basis = await prepare(id, eventDayId, member);

  return {
    eventDayId,
    reviewed: true,
    expectedScopeRevision: basis.expectedScopeRevision,
    expectedPricingRevision: basis.expectedPricingRevision,
    expectedDayUpdatedAt: basis.expectedDayUpdatedAt,
    currentOffer: basis.currentOffer,
    expectedDraftRevision: basis.draft?.revision ?? null,
    revisionReason,
    items: basis.items.map(({ item }) => item),
  };
}

async function send(
  id: string,
  eventDayId: string,
  member: Record<string, string>,
  revisionReason: string | null = null,
  expectedPendingReviewIds: string[] = [],
) {
  let workflow = await readWorkflow(id, member);

  for (const decision of workflow.dayDecisions)
    if (!decision.confirmedAt)
      workflow = await confirmRequestedDay(
        id,
        member,
        workflow,
        decision.eventDayId,
      );

  const activeDays = workflow.days.filter(
    (day) => day.status === "requested" || day.status === "scheduled",
  );

  const days = [];

  for (const day of activeDays) {
    const input = await draftInput(
      id,
      day.id,
      member,
      day.id === eventDayId ? revisionReason : null,
    );
    const { draft } = await call(
      `${inquiryPath(id)}/quotations/draft`,
      200,
      member,
      input,
    );
    const comparison = await call(
      `${inquiryPath(id)}/quotations/comparison?eventDayId=${day.id}`,
      200,
      member,
    );
    days.push({
      eventDayId: day.id,
      expectedDraftRevision: draft.revision,
      expectedPendingReviewIds:
        day.id === eventDayId
          ? expectedPendingReviewIds
          : (comparison?.reviews
              .filter((r: { status: string }) => r.status === "pending")
              .map((r: { id: string }) => r.id) ?? []),
    });
  }

  const result = await call(`${inquiryPath(id)}/quotations/send`, 200, member, {
    requestId: randomUUID(),
    days,
    expiryDays: null,
    downPayment: null,
  });
  const sent = bookingQuotationSchema.parse(result.quotation);
  const customer = inquiryCustomers.get(id);
  assert.ok(customer);
  const accepted = await call(
    `/quotations/${sent.id}/response`,
    200,
    customer,
    { action: "accepted", message: null },
  );
  const bookingQuote = bookingQuotationSchema.parse(accepted.quotation);

  const daily = bookingQuote.days.find((day) => day.eventDayId === eventDayId);

  assert.ok(daily);

  return {
    ...daily,
    bookingQuotationId: bookingQuote.id,
    allDays: bookingQuote.days,
  };
}

async function confirm(
  id: string,
  quotationId: string,
  member: Record<string, string>,
) {
  return confirmationStateSchema.parse(
    await call(`${inquiryPath(id)}/confirmation`, 200, member, {
      quotationId,
    }),
  );
}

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

async function customerNotifications(bookingId: string) {
  const { rows } = await pool.query<{
    type: string;
    payload: Record<string, unknown>;
  }>(
    `select n.type, n.payload from notifications n
      join notification_emails e on e.notification_id = n.id
      join booking_requests b on b.id = (n.payload->>'bookingRequestId')::uuid
        and b.customer_id = n.recipient_user_id
      where b.id = $1 and n.type <> 'quotation_sent'
      order by n.created_at`,
    [bookingId],
  );

  return rows;
}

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
  const selectedVenue = await venue(business);
  const { inquiryId, conversationId } = await submitInquiry(
    business,
    customer,
    [{ date: "2099-12-05", guestCount: 22, venueId: selectedVenue.id }],
  );
  const path = workflowPath(inquiryId);
  const customerThread = `/messages/conversations/${conversationId}`;
  const organizerThread = `${operations}/conversations/${conversationId}`;
  const start = inquiryWorkflowSchema.parse(
    await call(path, 200, member, undefined, edge),
  );
  assert.equal(start.timeZone, "America/Los_Angeles");
  assert.equal(start.days[0]?.guestCount, 22);
  assert.equal(start.days[0]?.venueName, "Hilltop Pavilion");
  assert.equal(start.revision, 0);
  assert.ok(
    start.dayDecisions.every(({ confirmedAt }) => confirmedAt === null),
  );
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
  assert.deepEqual(start.consultations, []);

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
        kind: "confirm_day",
        eventDayId: start.days[0]!.id,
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
  await save({
    kind: "save_day",
    eventDayId: start.days[0]!.id,
    day: plannedDay(start.days[0]!, evening(start.days[0]!.date)),
  });
  const savedCheck = await save({
    kind: "confirm_day",
    eventDayId: start.days[0]!.id,
  });
  assert.ok(savedCheck.dayDecisions[0]?.confirmedAt);
  const agreement = await save({
    kind: "save_day",
    eventDayId: savedCheck.days[0]!.id,
    day: plannedDay(savedCheck.days[0]!, { guestCount: 30 }),
  });
  assert.equal(start.days[0]?.guestCount, 22);
  assert.equal(agreement.days[0]?.guestCount, 30);
  assert.equal(agreement.dayDecisions[0]?.confirmedAt, null);
  const reloaded = inquiryWorkflowSchema.parse(await call(path, 200, member));
  assert.deepEqual(reloaded.dayDecisions, agreement.dayDecisions);
  assert.deepEqual(reloaded.days, agreement.days);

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
  // A replayed schedule and a recorded outcome notify nobody.
  const consultations = await customerNotifications(inquiryId);
  assert.deepEqual(
    consultations.map(({ type, payload }) => [
      type,
      payload.change,
      payload.time,
      payload.previous,
    ]),
    [
      ["consultation_updated", "scheduled", "10:00", null],
      ["consultation_updated", "scheduled", "11:00", null],
      [
        "consultation_updated",
        "rescheduled",
        "15:00",
        { date: "2099-12-02", time: "10:00" },
      ],
      ["consultation_updated", "cancelled", "15:00", null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(consultations), /Private decision/);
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
  const selectedVenue = await venue(business);
  const { inquiryId, conversationId } = await submitInquiry(
    business,
    customer,
    [{ date: "2099-12-05", guestCount: 22, venueId: selectedVenue.id }],
  );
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
  const state = await readWorkflow(inquiryId, admin);
  assert.equal(state.closedAt, null);
  assert.equal(state.revision, 0);
  assert.deepEqual(state.history, []);

  for (const action of [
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
    .deleteFrom("audit_events")
    .where("entity_id", "=", inquiryId)
    .where("action", "=", "booking_request.submitted_storefront")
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
      {
        kind: "save_day",
        eventDayId: state.days[0].id,
        day: plannedDay(state.days[0]!, evening(state.days[0]!.date)),
      },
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
        kind: "confirm_day",
        eventDayId: state.days[0].id,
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

test("customer time edits clear the affected day decision, under the booking revision", async () => {
  const business = await organizer("Time entry");
  const admin = await account(business, "admin");
  const customer = await account();
  const selectedVenue = await venue(business);
  const { inquiryId } = await submitInquiry(business, customer, [
    { date: "2099-12-05", guestCount: 22, venueId: selectedVenue.id },
    { date: "2099-12-07", guestCount: 30, venueId: selectedVenue.id },
  ]);
  const path = workflowPath(inquiryId);
  let state = inquiryWorkflowSchema.parse(await call(path, 200, admin));
  state = inquiryWorkflowSchema.parse(
    await call(
      path,
      200,
      admin,
      actionPayload(
        state.revision,
        {
          kind: "save_day",
          eventDayId: state.days[0]!.id,
          day: plannedDay(state.days[0]!, evening(state.days[0]!.date)),
        },
        state.bookingRevision,
      ),
    ),
  );

  state = await confirmRequestedDay(inquiryId, admin, state, state.days[0]!.id);

  const saved = await customerPatch(
    `${inquiryId}/requested-days/${state.days[0]!.id}/times`,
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

  assert.equal(current.dayDecisions[0]?.confirmedAt, null);
  assert.deepEqual(current.dayDecisions[1], state.dayDecisions[1]);

  const recheck = {
    kind: "confirm_day",
    eventDayId: state.days[0]!.id,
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
  assert.ok(reviewed.dayDecisions[0]?.confirmedAt);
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
      {
        kind: "save_day",
        eventDayId: state.days[0]!.id,
        day: plannedDay(state.days[0]!, { guestCount: 100 }),
      },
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
      eventDayId: state.days[0]!.id,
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
    assert.deepEqual(persisted.days, state.days);
    assert.deepEqual(persisted.consultations, []);
    assert.equal(persisted.followUp, null);
  }
});

test("cancelling a confirmable quoted inquiry keeps its issued quotation visible and prevents confirmation", async () => {
  const business = await organizer("Quoted inquiry");
  const owner = await account(business, "admin");
  const customer = await account();
  const place = await venue(business);
  const date = "2099-12-05";
  const { inquiryId } = await submitInquiry(business, customer, [
    { date, venueId: place.id, ...evening(date) },
  ]);
  const workflow = await readWorkflow(inquiryId, owner);
  const dayId = workflow.days[0]!.id;
  await confirmRequestedDay(inquiryId, owner, workflow, dayId);
  const first = await send(inquiryId, dayId, owner);
  assert.equal((await confirmation(inquiryId, owner)).canConfirm, true);

  const path = inquiryPath(inquiryId);
  const input = {
    ...(await draftInput(inquiryId, dayId, owner, "New delivery terms")),
  };
  const { draft } = await call(`${path}/quotations/draft`, 200, owner, input);
  assert.equal(draft.eventDayId, dayId);
  const draftOnly = await confirmation(inquiryId, owner);
  assert.equal(draftOnly.canConfirm, true);
  assert.equal(draftOnly.currentQuotation?.id, first.bookingQuotationId);

  const revised = await send(inquiryId, dayId, owner, "New delivery terms");
  assert.equal(revised.version, 2);
  assert.equal(revised.previousQuotationId, first.bookingQuotationId);
  assert.equal(
    (await confirmation(inquiryId, owner)).currentQuotation?.id,
    revised.bookingQuotationId,
  );
  await call(`${path}/confirmation`, 409, owner, {
    quotationId: first.bookingQuotationId,
  });
  const cancelled = await customerPatch(inquiryId + "/cancel", customer, {
    reason: "Changed plans",
  });
  assert.equal(cancelled.status, 200, await cancelled.clone().text());
  const { bookingRequest } = await cancelled.json();
  assert.equal(bookingRequest.status, "cancelled");
  assert.equal(bookingRequest.salesMilestone, null);

  const blocked = await draftInput(inquiryId, dayId, owner, "Updated scope");
  await call(`${path}/quotations/draft`, 409, owner, blocked);
  await call(`${path}/quotations/send`, 409, owner, {
    requestId: randomUUID(),
    days: [
      {
        eventDayId: dayId,
        expectedDraftRevision: randomUUID(),
        expectedPendingReviewIds: [],
      },
    ],
    expiryDays: null,
    downPayment: null,
  });
  await call(`${path}/confirmation`, 409, owner, {
    quotationId: revised.bookingQuotationId,
  });
  const saved = await confirmation(inquiryId, owner);
  assert.equal(saved.canConfirm, false);
  assert.equal(saved.readOnly, true);
  assert.equal(saved.confirmed, null);
  assert.equal(saved.currentQuotation, null);
  const history = await call(
    `/booking-requests/${inquiryId}/quotations`,
    200,
    customer,
  );
  assert.deepEqual(
    history.quotations.map(
      ({ id, status }: { id: string; status: string }) => ({ id, status }),
    ),
    [
      { id: revised.bookingQuotationId, status: "outdated" },
      { id: first.bookingQuotationId, status: "superseded" },
    ],
  );
});

test("customer cancellation waiting on a confirmation sees the workflow committed under the booking lock", async () => {
  const business = await organizer("Confirmation");
  const customer = await account();
  const owner = await account(business, "admin");
  const place = await venue(business);
  const date = "2099-12-05";
  const { inquiryId } = await submitInquiry(business, customer, [
    { date, venueId: place.id, ...evening(date) },
  ]);
  const start = await readWorkflow(inquiryId, owner);
  const dayId = start.days[0]!.id;
  await confirmRequestedDay(inquiryId, owner, start, dayId);
  const quote = await send(inquiryId, dayId, owner);
  const ownerId = (
    await db
      .selectFrom("sessions")
      .select("user_id")
      .where("token_hash", "=", hashSessionToken(owner.Cookie.split("=")[1]!))
      .executeTakeFirstOrThrow()
  ).user_id;
  const client = await pool.connect();
  let pending: Promise<Response> | undefined;

  try {
    await client.query("begin");
    const {
      rows: [lock],
    } = await client.query<{ pid: number }>(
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
      const result = await pool.query<{ blocked: boolean }>(
        "select exists (select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))) as blocked",
        [lock!.pid],
      );
      blocked = result.rows[0]!.blocked;

      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.ok(blocked, "Cancellation must wait for the booking lock");
    await client.query("update event_days set status='scheduled' where id=$1", [
      dayId,
    ]);
    await client.query(
      `insert into inquiry_event_briefs
        (booking_request_id, event_day_id, organizer_id, quotation_id, confirmed_by, evidence)
       values ($1, $2, $3, $4, $5, 'Agreement recorded')`,
      [inquiryId, dayId, business, quote.id, ownerId],
    );
    await client.query("commit");
    assert.equal((await pending).status, 409);
  } finally {
    await client.query("rollback");
    client.release();
    await pending;
  }

  const times = await customerPatch(
    `${inquiryId}/requested-days/${dayId}/times`,
    customer,
    {
      ...evening(date),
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
  assert.equal(
    (await readWorkflow(inquiryId, owner)).terminalState,
    "confirmed",
  );
  const handoff = await confirmation(inquiryId, owner);
  assert.equal(handoff.readOnly, true);
  assert.equal(handoff.confirmed?.quotation.id, quote.bookingQuotationId);
  assert.equal(Object.hasOwn(handoff.confirmed!, "evidence"), false);
  assert.equal(
    (
      await db
        .selectFrom("inquiry_event_briefs")
        .select("evidence")
        .where("event_day_id", "=", dayId)
        .executeTakeFirstOrThrow()
    ).evidence,
    "Agreement recorded",
  );
  const state = await readWorkflow(inquiryId, owner);
  await call(
    workflowPath(inquiryId),
    409,
    owner,
    actionPayload(
      state.revision,
      {
        kind: "save_day",
        eventDayId: dayId,
        day: plannedDay(state.days[0]!, { guestCount: 30 }),
      },
      state.bookingRevision,
    ),
  );
});

test("customer cancellation of the last requested day leaves the booking for the organizer to cancel", async () => {
  const business = await organizer("Requested day cancellation");
  const owner = await account(business, "admin");
  const customer = await account();
  const { inquiryId } = await submitInquiry(business, customer);
  const state = await readWorkflow(inquiryId, owner);
  const day = state.days[0]!;
  const before = await db
    .selectFrom("booking_requests")
    .select("status")
    .where("id", "=", inquiryId)
    .executeTakeFirstOrThrow();
  const result = await call(
    `/booking-requests/${inquiryId}/days/${day.id}/requested-change`,
    200,
    customer,
    {
      kind: "cancel",
      proposedDate: null,
      expectedUpdatedAt: state.bookingRevision,
    },
  );
  assert.equal(result.bookingRequest.status, before.status);
  const after = await readWorkflow(inquiryId, owner);
  assert.equal(after.days[0]?.status, "cancelled");

  const closed = await changeWorkflow(inquiryId, owner, after, {
    kind: "cancel_booking",
    reason: "Client cancelled",
  });
  assert.equal(closed.terminalState, "cancelled");
  const history = await db
    .selectFrom("booking_request_status_history")
    .select("reason")
    .where("booking_request_id", "=", inquiryId)
    .where("status", "=", "cancelled")
    .execute();
  assert.deepEqual(history, [{ reason: "Client cancelled" }]);
});

test("whole booking confirmation preserves operational history across three days", async () => {
  const business = await organizer("Three day event");
  const owner = await account(business, "admin");
  const inquiryOnly = await account(business);
  const customer = await account();
  const originalVenue = await venue(business);
  const replacementVenue = await venue(business, "Other hall", 25000);
  const music = await catalogService(business);
  const dates = ["2099-12-20", "2099-12-21", "2099-12-22"];

  const { inquiryId, conversationId } = await submitInquiry(
    business,
    customer,
    dates.map((date, index) => ({
      date,
      ...evening(date),
      guestCount: 22 + index,
      venueId: originalVenue.id,
      services: [
        {
          serviceId: music.id,
          requestedHours: index + 3,
          notes: "Private service arrival",
        },
      ],
    })),
  );

  const path = inquiryPath(inquiryId);
  let state = await readWorkflow(inquiryId, owner);
  const [first, second, third] = state.days;
  assert.ok(first && second && third);

  for (const day of state.days)
    state = await confirmRequestedDay(inquiryId, owner, state, day.id);

  const friday = await send(inquiryId, first.id, owner);

  const saturday = friday.allDays.find((day) => day.eventDayId === second.id)!;

  const sunday = friday.allDays.find((day) => day.eventDayId === third.id)!;

  assert.deepEqual(
    [friday.version, saturday.version, sunday.version],
    [1, 1, 1],
  );
  assert.deepEqual(
    [
      friday.totalAmountMinor,
      saturday.totalAmountMinor,
      sunday.totalAmountMinor,
    ],
    [2000000, 2000000, 2050000],
  );
  await call(`${path}/confirmation`, 404, inquiryOnly, {
    quotationId: friday.bookingQuotationId,
  });
  const limited = await readWorkflow(inquiryId, inquiryOnly);
  assert.equal(limited.canManageDays, false);
  assert.deepEqual(limited.dayDecisions, []);
  assert.deepEqual(limited.history, []);
  assert.doesNotMatch(JSON.stringify(limited), /Private service arrival/);

  const siblingChecks = state.dayDecisions.filter(
    ({ eventDayId }) => eventDayId !== second.id,
  );

  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "save_day",
    eventDayId: second.id,
    day: plannedDay(second, { venueId: replacementVenue.id }),
  });
  assert.deepEqual(
    state.dayDecisions.filter(({ eventDayId }) => eventDayId !== second.id),
    siblingChecks,
  );
  const pending = await confirmation(inquiryId, owner);
  assert.equal(pending.currentQuotation, null);
  assert.ok(pending.blockers.some(({ kind }) => kind === "quote"));
  await call(`${path}/confirmation`, 409, owner, {
    quotationId: friday.bookingQuotationId,
  });
  const comparison = await call(
    `${path}/quotations/comparison?eventDayId=${second.id}`,
    200,
    owner,
  );

  assert.equal(comparison.quotation.status, "outdated");
  assert.equal(comparison.quotation.id, saturday.id);
  assert.ok(comparison.reviews.length);

  const revised = await send(
    inquiryId,
    second.id,
    owner,
    "Venue upgrade",
    comparison.reviews.map(({ id }: { id: string }) => id),
  );

  assert.equal(revised.totalAmountMinor - saturday.totalAmountMinor, 1000000);
  assert.equal(revised.previousQuotationId, friday.bookingQuotationId);

  const revisedFirst = revised.allDays.find(
    (day) => day.eventDayId === first.id,
  )!;

  const revisedThird = revised.allDays.find(
    (day) => day.eventDayId === third.id,
  )!;

  const confirmed = await confirm(inquiryId, revised.bookingQuotationId, owner);
  assert.equal(confirmed.confirmed?.quotation.id, revised.bookingQuotationId);
  state = await readWorkflow(inquiryId, owner);
  assert.ok(state.days.every(({ status }) => status === "scheduled"));

  const link = async (eventDayId: string) => {
    const { url } = await call(
      `${path}/preparation/days/${eventDayId}/staff-link`,
      200,
      owner,
      { action: "create" },
    );

    return { Authorization: `Bearer ${new URL(url).hash.slice(1)}` };
  };

  const secondLink = await link(second.id);
  const thirdLink = await link(third.id);
  await call("/staff-timeline", 200, secondLink);
  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "postpone_day",
    eventDayId: second.id,
  });
  await call("/staff-timeline", 404, secondLink);
  const moveDate = "2099-12-23";

  const currentSecond = state.days.find(({ id }) => id === second.id)!;

  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "move_day",
    eventDayId: second.id,
    day: plannedDay(currentSecond, { date: moveDate, ...evening(moveDate) }),
  });

  const original = state.days.find(({ id }) => id === second.id)!;

  assert.equal(original.status, "moved");
  assert.ok(original.replacementEventDayId);
  const replacementLink = await link(original.replacementEventDayId);
  assert.equal(
    (await call("/staff-timeline", 200, replacementLink)).day,
    moveDate,
  );
  await call("/staff-timeline", 404, secondLink);
  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "cancel_day",
    eventDayId: third.id,
  });
  await call("/staff-timeline", 404, thirdLink);
  await call("/staff-timeline", 200, replacementLink);
  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "postpone_day",
    eventDayId: first.id,
  });
  state = await changeWorkflow(inquiryId, owner, state, {
    kind: "cancel_day",
    eventDayId: original.replacementEventDayId!,
  });
  assert.notEqual(state.terminalState, "cancelled");
  const finalCancellation = actionPayload(
    state.revision,
    { kind: "cancel_day", eventDayId: first.id },
    state.bookingRevision,
  );
  state = inquiryWorkflowSchema.parse(
    await call(workflowPath(inquiryId), 200, owner, finalCancellation),
  );
  assert.equal(state.terminalState, "cancelled");
  await call(workflowPath(inquiryId), 200, owner, finalCancellation);
  const cancellationMessages = await db
    .selectFrom("messages")
    .select("id")
    .where("conversation_id", "=", conversationId)
    .where("inquiry_milestone", "=", "booking_cancelled")
    .execute();
  assert.equal(cancellationMessages.length, 1);
  const cancelledStatus = await db
    .selectFrom("booking_request_status_history")
    .select(["status", "reason"])
    .where("booking_request_id", "=", inquiryId)
    .where("status", "=", "cancelled")
    .execute();
  assert.deepEqual(cancelledStatus, [
    { status: "cancelled", reason: "All event days were cancelled" },
  ]);
  assert.deepEqual(
    (await customerNotifications(inquiryId)).map(({ type, payload }) => [
      type,
      payload.change ?? payload.status,
      payload.eventDayId,
    ]),
    [
      ["booking_confirmed", undefined, undefined],
      ["event_day_updated", "postponed", second.id],
      ["event_day_updated", "moved", original.replacementEventDayId],
      ["event_day_updated", "cancelled", third.id],
      ["event_day_updated", "postponed", first.id],
      ["event_day_updated", "cancelled", original.replacementEventDayId],
      ["booking_status_updated", "cancelled", undefined],
    ],
  );
  await call("/staff-timeline", 404, replacementLink);
  await call(`${path}/preparation`, 404, owner);

  const briefs = await db
    .selectFrom("inquiry_event_briefs")
    .select(["event_day_id", "quotation_id"])
    .where("booking_request_id", "=", inquiryId)
    .execute();
  assert.deepEqual(
    new Map(
      briefs.map(({ event_day_id, quotation_id }) => [
        event_day_id,
        quotation_id,
      ]),
    ),
    new Map([
      [first.id, revisedFirst.id],
      [second.id, revised.id],
      [third.id, revisedThird.id],
    ]),
  );
  const confirmedMessages = await db
    .selectFrom("messages")
    .select("id")
    .where("conversation_id", "=", conversationId)
    .where("inquiry_milestone", "=", "booking_confirmed")
    .execute();
  assert.equal(confirmedMessages.length, 1);
  assert.equal(
    (await confirmation(inquiryId, owner)).confirmed?.quotation.id,
    revised.bookingQuotationId,
  );
  const quotationHistory = await call(
    `/booking-requests/${inquiryId}/quotations`,
    200,
    customer,
  );
  assert.ok(
    quotationHistory.quotations.some(
      ({ id }: { id: string }) => id === revised.bookingQuotationId,
    ),
  );
  const customerBooking = await call(
    `/booking-requests/${inquiryId}`,
    200,
    customer,
  );
  assert.doesNotMatch(
    JSON.stringify(customerBooking),
    /Private service arrival|staff_link_token/,
  );
});

test("an organizer can save a day without selections, but cannot confirm or quote it", async () => {
  const business = await organizer("Empty planning scope");
  const admin = await account(business, "admin");
  const customer = await account();
  const place = await venue(business);
  const { inquiryId } = await submitInquiry(business, customer);
  let state = await readWorkflow(inquiryId, admin);
  const day = state.days[0]!;
  const eventDayId = day.id;
  const plan = plannedDay(day, { ...evening(day.date), venueId: null });
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId,
    day: plan,
  });

  const dayDecision = () =>
    state.dayDecisions.find((decision) => decision.eventDayId === eventDayId);

  state = await readWorkflow(inquiryId, admin);
  assert.equal(
    Date.parse(state.days.find((day) => day.id === eventDayId)?.startsAt ?? ""),
    Date.parse(plan.startsAt!),
  );
  assert.equal(dayDecision()?.blockedReason, noInquiryPlanning);

  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId,
    day: { ...plan, venueId: place.id },
  });
  state = await confirmRequestedDay(inquiryId, admin, state, eventDayId);
  assert.ok(dayDecision()?.confirmedAt);

  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId,
    day: plan,
  });
  state = await readWorkflow(inquiryId, admin);
  assert.equal(state.days.find((day) => day.id === eventDayId)?.venueId, null);
  assert.equal(dayDecision()?.blockedReason, noInquiryPlanning);
  const denied = await call(
    workflowPath(inquiryId),
    409,
    admin,
    actionPayload(
      state.revision,
      {
        kind: "confirm_day",
        eventDayId,
      },
      state.bookingRevision,
    ),
  );
  assert.equal(denied.error, noInquiryPlanning);
  assert.deepEqual((await prepare(inquiryId, eventDayId, admin)).items, []);
  const emptyDraft = await call(
    `${inquiryPath(inquiryId)}/quotations/draft`,
    200,
    admin,
    await draftInput(inquiryId, eventDayId, admin),
  );
  await call(`${inquiryPath(inquiryId)}/quotations/send`, 409, admin, {
    requestId: randomUUID(),
    days: [
      {
        eventDayId,
        expectedDraftRevision: emptyDraft.draft.revision,
        expectedPendingReviewIds: [],
      },
    ],
    expiryDays: null,
    downPayment: null,
  });
  const readiness = await confirmation(inquiryId, admin);
  assert.ok(readiness.blockers.some(({ kind }) => kind === "planning"));
  assert.equal(readiness.canConfirm, false);
});

test("a venue-only booking can be confirmed and moved", async () => {
  const business = await organizer("Venue events");
  const admin = await account(business, "admin");
  const place = await venue(business);
  const date = "2099-12-05";
  const { inquiryId } = await submitInquiry(business, await account(), [
    { date, venueId: place.id, ...evening(date) },
  ]);
  let state = await readWorkflow(inquiryId, admin);
  const day = state.days[0]!;
  const quote = await send(inquiryId, day.id, admin);
  assert.deepEqual(
    quote.items.map(({ type, amountMinor }) => [type, amountMinor]),
    [["venue", 1500000]],
  );
  const confirmed = await confirm(inquiryId, quote.bookingQuotationId, admin);
  assert.equal(confirmed.confirmed?.quotation.id, quote.bookingQuotationId);
  state = await readWorkflow(inquiryId, admin);
  const replacementDate = "2099-12-24";
  const move = {
    kind: "move_day",
    eventDayId: day.id,
    day: plannedDay(day, {
      date: replacementDate,
      ...evening(replacementDate),
    }),
  } as const;

  state = await changeWorkflow(inquiryId, admin, state, move);

  const old = state.days.find(({ id }) => id === day.id);

  const replacement = state.days.find(
    ({ id }) => id === old?.replacementEventDayId,
  );

  assert.equal(replacement?.date, replacementDate);
  assert.equal(replacement?.venueId, place.id);
  assert.equal(replacement?.status, "scheduled");
  assert.equal(
    (await confirmation(inquiryId, admin)).confirmed?.quotation.id,
    quote.bookingQuotationId,
  );
});

test("removing the catalog venue leaves a package-only day ready to quote, confirm and move", async () => {
  const business = await organizer("Package planning");
  const admin = await account(business, "admin");
  const outsider = await account(await organizer("Other planning"), "admin");
  const customer = await account();
  const place = await venue(business);
  const date = "2099-12-05";
  const { inquiryId } = await submitInquiry(business, customer, [
    { date, venueId: place.id, ...evening(date) },
  ]);
  const path = inquiryPath(inquiryId);
  let state = await readWorkflow(inquiryId, admin);
  const day = state.days[0]!;
  const { package: custom } = await call(`${path}/custom-package`, 200, admin, {
    eventDayId: day.id,
    name: "Private reception",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 19800000 },
    expectedBookingUpdatedAt: state.bookingRevision,
  });
  state = await readWorkflow(inquiryId, admin);
  await call(
    workflowPath(inquiryId),
    404,
    outsider,
    actionPayload(
      state.revision,
      {
        kind: "save_day",
        eventDayId: day.id,
        day: plannedDay(day, { packageId: custom.id }),
      },
      state.bookingRevision,
    ),
  );
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId: day.id,
    day: plannedDay(day, { packageId: custom.id, venueId: null }),
  });
  state = await confirmRequestedDay(inquiryId, admin, state, day.id);

  const editPackage = async (maxGuests: number, expectedUpdatedAt: string) => {
    const response = await app.request(`/v1${path}/custom-package`, {
      method: "PATCH",
      headers: { ...admin, "Content-Type": "application/json" },
      body: JSON.stringify({
        eventDayId: day.id,
        name: custom.name,
        maxGuests,
        price: { kind: "fixed", currency: "PHP", amountMinor: 19800000 },
        expectedBookingUpdatedAt: state.bookingRevision,
        expectedUpdatedAt,
      }),
    });
    assert.equal(response.status, 200, await response.clone().text());

    return (await response.json()).package;
  };

  const samePackage = await editPackage(100, custom.updatedAt);
  const samePlan = await readWorkflow(inquiryId, admin);
  assert.equal(
    samePlan.dayDecisions[0]?.confirmedAt,
    state.dayDecisions[0]?.confirmedAt,
  );
  state = samePlan;
  await editPackage(90, samePackage.updatedAt);
  state = await readWorkflow(inquiryId, admin);
  assert.equal(
    state.dayDecisions[0]?.confirmedAt,
    samePlan.dayDecisions[0]?.confirmedAt,
  );
  const staleDayRevision = state.days[0]!.updatedAt;
  await pool.query(
    "update event_days set updated_at=updated_at + interval '1 microsecond' where id=$1",
    [day.id],
  );
  await call(`${path}/use-latest-version`, 409, admin, {
    eventDayId: day.id,
    kind: "package",
    itemId: custom.id,
    expectedDayUpdatedAt: staleDayRevision,
  });
  state = await readWorkflow(inquiryId, admin);
  state = inquiryWorkflowSchema.parse(
    await call(`${path}/use-latest-version`, 200, admin, {
      eventDayId: day.id,
      kind: "package",
      itemId: custom.id,
      expectedDayUpdatedAt: state.days[0]!.updatedAt,
    }),
  );
  assert.equal(state.dayDecisions[0]?.confirmedAt, null);
  assert.equal(state.days[0]?.packageId, custom.id);
  const input = await draftInput(inquiryId, day.id, admin);
  const { draft } = await call(`${path}/quotations/draft`, 200, admin, input);
  assert.equal(
    (await prepare(inquiryId, day.id, admin)).draft?.revision,
    draft.revision,
  );
  const quote = await send(inquiryId, day.id, admin);
  assert.deepEqual(
    quote.items.map(({ type, amountMinor }) => [type, amountMinor]),
    [["package", 19800000]],
  );
  const history = await call(
    `/booking-requests/${inquiryId}/quotations`,
    200,
    customer,
  );
  assert.equal(history.currentOffer.id, quote.bookingQuotationId);
  assert.deepEqual(history.currentOffer.days[0], quote.allDays[0]);
  assert.equal((await confirmation(inquiryId, admin)).canConfirm, true);
  await confirm(inquiryId, quote.bookingQuotationId, admin);
  state = await readWorkflow(inquiryId, admin);
  const replacementDate = "2099-12-28";
  const move = {
    kind: "move_day",
    eventDayId: day.id,
    day: plannedDay(state.days[0]!, {
      date: replacementDate,
      ...evening(replacementDate),
    }),
  } as const;
  state = await changeWorkflow(inquiryId, admin, state, move);
  assert.equal(
    state.days.find(({ date }) => date === replacementDate)?.packageId,
    custom.id,
  );
});

test("planning edits invalidate only affected day decisions and reject stale or foreign writes", async () => {
  const business = await organizer("Planning checks");
  const admin = await account(business, "admin");
  const outsider = await account(await organizer("Other business"), "admin");
  const customer = await account();
  const place = await venue(business);

  const { inquiryId } = await submitInquiry(
    business,
    customer,
    ["2099-12-05", "2099-12-07"].map((date) => ({
      date,
      ...evening(date),
      venueId: place.id,
    })),
  );

  const path = workflowPath(inquiryId);
  let state = await readWorkflow(inquiryId, admin);
  const [first, second] = state.days;
  assert.ok(first && second);

  for (const day of state.days)
    state = await confirmRequestedDay(inquiryId, admin, state, day.id);

  const request = actionPayload(
    state.revision,
    {
      kind: "save_day",
      eventDayId: first.id,
      day: plannedDay(first, { guestCount: 45 }),
    },
    state.bookingRevision,
  );
  await call(path, 404, outsider, request);
  const saved = inquiryWorkflowSchema.parse(
    await call(path, 200, admin, request),
  );
  assert.deepEqual(await call(path, 200, admin, request), saved);
  assert.equal(saved.days[0]?.id, first.id);
  assert.equal(
    saved.dayDecisions.find(({ eventDayId }) => eventDayId === first.id)
      ?.confirmedAt,
    null,
  );
  assert.deepEqual(
    saved.dayDecisions.find(({ eventDayId }) => eventDayId === second.id),
    state.dayDecisions.find(({ eventDayId }) => eventDayId === second.id),
  );
  await call(
    path,
    409,
    admin,
    actionPayload(
      state.revision,
      { kind: "remove_day", eventDayId: second.id },
      state.bookingRevision,
    ),
  );
  state = saved;
  await call(
    path,
    404,
    admin,
    actionPayload(
      state.revision,
      { kind: "remove_day", eventDayId: randomUUID() },
      state.bookingRevision,
    ),
  );
  await call(
    path,
    400,
    admin,
    actionPayload(
      state.revision,
      {
        kind: "save_day",
        eventDayId: first.id,
        day: plannedDay(first, {
          startsAt: first.endsAt,
          endsAt: first.startsAt,
        }),
      },
      state.bookingRevision,
    ),
  );
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId: first.id,
    day: plannedDay(first, { endsAt: null }),
  });
  assert.equal(state.days.find((day) => day.id === first.id)?.endsAt, null);
  assert.ok(
    state.dayDecisions.find(({ eventDayId }) => eventDayId === first.id)
      ?.blockedReason,
  );
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId: first.id,
    day: plannedDay(state.days[0]!, { startsAt: null, endsAt: null }),
  });
  assert.ok(
    state.dayDecisions.find(({ eventDayId }) => eventDayId === first.id)
      ?.blockedReason,
  );
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "save_day",
    eventDayId: first.id,
    day: plannedDay(state.days[0]!, { ...evening(first.date) }),
  });
  state = await changeWorkflow(inquiryId, admin, state, {
    kind: "remove_day",
    eventDayId: second.id,
  });
  assert.deepEqual(
    state.days.map(({ id }) => id),
    [first.id],
  );
  assert.equal(state.days[0]?.endDate, "2099-12-06");
});

test("intake rejects retired date options, incomplete schedules block confirmation and overlaps remain available", async () => {
  const business = await organizer("Concurrent events");
  const owner = await account(business, "admin");
  const customer = await account();
  const place = await venue(business);
  const date = "2099-12-30";
  const input = {
    submissionKey: randomUUID(),
    eventType: "Wedding",
    contactName: "Ana Luna",
    phoneNumber: "+63 917 123 4567",
    timeZone: "Asia/Manila",
  };

  for (const invalid of [
    { requestedDays: [], dateFlexible: true },
    { requestedDays: [{ date }, { date }], datesAreAlternatives: true },
  ])
    await call(`/organizers/${business}/inquiries`, 400, customer, {
      ...input,
      ...invalid,
    });

  const booked: string[] = [];

  for (let index = 0; index < 2; index += 1) {
    const { inquiryId } = await submitInquiry(business, customer, [
      { date, venueId: place.id },
    ]);
    const state = await readWorkflow(inquiryId, owner);
    const day = state.days[0]!;
    booked.push(day.id);
    assert.equal((await confirmation(inquiryId, owner)).canConfirm, false);
    await call(workflowPath(inquiryId), 400, owner, {
      ...actionPayload(state.revision, { kind: "complete_follow_up" }),
      action: { kind: "set_date_options", datesAreAlternatives: true },
    });
    const planned = await changeWorkflow(inquiryId, owner, state, {
      kind: "save_day",
      eventDayId: day.id,
      day: plannedDay(day, { ...evening(date) }),
    });
    await confirmRequestedDay(inquiryId, owner, planned, day.id);
    const quotation = await send(inquiryId, day.id, owner);
    await confirm(inquiryId, quotation.bookingQuotationId, owner);
  }

  const result = await pool.query(
    "select status, event_date::text as date, starts_at, ends_at from event_days where id=any($1::uuid[])",
    [booked],
  );
  assert.equal(result.rowCount, 2);
  assert.equal(result.rows[0].status, "scheduled");
  assert.deepEqual(result.rows[0], result.rows[1]);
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
  const service = await insertServiceFixture(db, {
    organizer_id: business,
    slug: randomUUID(),
    name: "DJ",
    description: "Music",
  });
  await insertDayServiceFixture(db, {
    event_day_id: first!.id,
    service_id: service.id,
    added_by: "customer",
    notes: "PRIVATE_SERVICE_NOTE",
    requested_hours: 4,
  });

  const { rows: venues } = await Promise.all([
    insertVenueFixture(db, {
      organizer_id: business,
      name: "Garden",
      slug: randomUUID(),
      fixed_price_pesos: 15000,
      published_at: new Date(),
    }),
    insertVenueFixture(db, {
      organizer_id: business,
      name: "Ballroom",
      slug: randomUUID(),
      fixed_price_pesos: 25000,
      published_at: new Date(),
    }),
    insertVenueFixture(db, {
      organizer_id: foreignBusiness,
      name: "Foreign",
      slug: randomUUID(),
      fixed_price_pesos: 5000,
      published_at: new Date(),
    }),
  ]).then((rows) => ({ rows }));

  const [garden, ballroom, foreign] = venues;
  await Promise.all([
    insertDayVenueFixture(db, {
      event_day_id: first!.id,
      venue_id: garden!.id,
      added_by: "customer",
    }),
    insertDayVenueFixture(db, {
      event_day_id: second!.id,
      venue_id: garden!.id,
      added_by: "customer",
    }),
  ]);
  const headerId = randomUUID();
  await pool.query(
    "insert into booking_quotations (id, booking_request_id, version, created_by) values ($1,$2,1,$3)",
    [headerId, booking!.id, actor],
  );
  const { rows: quotes } = await pool.query<{ id: string }>(
    `insert into event_days_quotations (event_day_id, booking_quotation_id, reviewed_at, day_snapshot)
     values ($1, $3, now(), $4), ($2, $3, now(), $5) returning id`,
    [
      first!.id,
      second!.id,
      headerId,
      JSON.stringify({
        eventDate: "2099-12-05",
        guestCount: 30,
        setup: null,
        startsAt: null,
        endsAt: null,
        scopeRevision: "fixture",
        pricingRevision: "fixture",
      }),
      JSON.stringify({
        eventDate: "2099-12-06",
        guestCount: 60,
        setup: null,
        startsAt: null,
        endsAt: null,
        scopeRevision: "fixture",
        pricingRevision: "fixture",
      }),
    ],
  );
  await pool.query(
    `update event_days set decision_at=now(), decision_by=$2,
       decision_snapshot=public.event_day_decision_scope(id) where booking_request_id=$1`,
    [booking!.id, actor],
  );
  await pool.query(
    "update booking_quotations set status='sent', sent_at=now() where id=$1",
    [headerId],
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
    (
      await pool.query(
        `select id from event_days_quotation_reviews where quotation_id in ($1,$2)`,
        [quotes[0]!.id, quotes[1]!.id],
      )
    ).rowCount,
    1,
  );
  state = inquiryWorkflowSchema.parse(
    await call(path, 200, manager, save(first!.id, ballroom!.id)),
  );
  const reviews = await pool.query(
    `select quotation_id, change_type, previous_snapshot, current_snapshot, status from event_days_quotation_reviews where quotation_id = $1 order by created_at`,
    [quotes[0]!.id],
  );
  assert.deepEqual(reviews.rows, [
    {
      quotation_id: quotes[0]!.id,
      change_type: "venue",
      previous_snapshot: {
        id: garden!.id,
        name: "Garden",
        fixedPricePesos: 15000,
        excessMinutes: 0,
      },
      current_snapshot: {
        id: ballroom!.id,
        name: "Ballroom",
        fixedPricePesos: 25000,
        excessMinutes: 0,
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
    (
      await pool.query(
        `select id from event_days_quotation_reviews where quotation_id in ($1,$2)`,
        [quotes[0]!.id, quotes[1]!.id],
      )
    ).rowCount,
    3,
  );
  const origin = await pool.query(
    `select event_day_id, added_by from event_days_venue where event_day_id in ($1, $2) order by event_day_id`,
    [first!.id, second!.id],
  );
  assert.ok(origin.rows.every((row) => row.added_by === "organizer"));
});

test("Planning resolves a venue and keeps no-op approvals and revisions", async () => {
  const business = await organizer("Venue planning");
  const owner = await account(business, "admin");
  const customer = await account();
  const hall = await venue(business);
  const service = await catalogService(business);
  const { inquiryId } = await submitInquiry(business, customer, [
    {
      date: "2099-10-10",
      guestCount: 22,
      venueId: hall.id,
      startsAt: "2099-10-10T10:00:00Z",
      endsAt: "2099-10-10T18:00:00Z",
      services: [{ serviceId: service.id }],
    },
  ]);
  let state = await readWorkflow(inquiryId, owner);
  state = await confirmRequestedDay(inquiryId, owner, state, state.days[0]!.id);
  const original = state.days[0]!;
  const privatePlan = {
    ...plannedDay(original),
    venueId: null,
    venueKind: "customer_provided",
    customerVenue: {
      name: " Hotel ",
      address: " Main Street ",
      instructions: " ",
    },
  };
  const changed = inquiryWorkflowSchema.parse(
    await call(workflowPath(inquiryId), 200, owner, {
      requestId: randomUUID(),
      expectedRevision: state.revision,
      expectedBookingRevision: state.bookingRevision,
      action: { kind: "save_day", eventDayId: original.id, day: privatePlan },
    }),
  );
  assert.deepEqual(changed.days[0]!.customerVenue, {
    name: "Hotel",
    address: "Main Street",
    instructions: null,
  });
  assert.equal(changed.dayDecisions[0]!.confirmedAt, null);
  assert.equal(changed.days[0]!.venueId, null);
  const list = await call(`${operations}/inquiries`, 200, owner);

  const preview = list.bookingRequests.find(
    (booking: { id: string }) => booking.id === inquiryId,
  );

  assert.equal(preview.eventDays[0].venueKind, "customer_provided");
  assert.equal(preview.eventDays[0].customerVenue, null);
  const detail = await call(`${operations}/inquiries/${inquiryId}`, 200, owner);
  assert.equal(
    detail.bookingRequest.eventDays[0].customerVenue.address,
    "Main Street",
  );
  const otherBusiness = await organizer("Other venue planner");
  const outsider = await account(otherBusiness, "admin");
  await call(`${operations}/inquiries/${inquiryId}`, 404, outsider);
  await call(workflowPath(inquiryId), 400, owner, {
    requestId: randomUUID(),
    expectedRevision: changed.revision,
    expectedBookingRevision: changed.bookingRevision,
    action: {
      kind: "save_day",
      eventDayId: original.id,
      day: {
        ...plannedDay(changed.days[0]!),
        venueId: null,
        packageId: null,
        services: [],
      },
    },
  });
  state = await confirmRequestedDay(inquiryId, owner, changed, original.id);
  const unchanged = inquiryWorkflowSchema.parse(
    await call(workflowPath(inquiryId), 200, owner, {
      requestId: randomUUID(),
      expectedRevision: state.revision,
      expectedBookingRevision: state.bookingRevision,
      action: { kind: "save_day", eventDayId: original.id, day: privatePlan },
    }),
  );
  assert.equal(unchanged.bookingRevision, state.bookingRevision);
  assert.equal(unchanged.days[0]!.updatedAt, state.days[0]!.updatedAt);
  assert.equal(
    unchanged.dayDecisions[0]!.confirmedAt,
    state.dayDecisions[0]!.confirmedAt,
  );
  await send(inquiryId, original.id, owner);
  state = await readWorkflow(inquiryId, owner);
  await call(
    `/booking-requests/${inquiryId}/days/${original.id}/requested-change`,
    200,
    customer,
    {
      kind: "venue_change",
      expectedUpdatedAt: state.bookingRevision,
      payload: {
        venueKind: "customer_provided",
        customerVenue: {
          name: "Hotel",
          address: "New Street",
          instructions: "private instructions",
        },
      },
    },
  );
  const comparison = await call(
    `${inquiryPath(inquiryId)}/quotations/comparison?eventDayId=${original.id}`,
    200,
    owner,
  );

  const review = comparison.reviews.find(
    (item: { changeType: string }) => item.changeType === "venue",
  );

  assert.ok(review);
  assert.equal(review.previousSnapshot.address, "Main Street");
  assert.equal(review.currentSnapshot.address, "New Street");
  assert.equal(JSON.stringify(review).includes("private instructions"), false);
  await pool.query("update event_days set status='scheduled' where id=$1", [
    original.id,
  ]);
  const requested = await call(
    `/booking-requests/${inquiryId}/days/${original.id}/change-requests`,
    201,
    customer,
    { kind: "reschedule", proposedDate: "2099-10-12" },
  );
  const businessRow = await db
    .selectFrom("organizers")
    .select("slug")
    .where("id", "=", business)
    .executeTakeFirstOrThrow();
  const decision = await call(
    `/organizers/${businessRow.slug}/change-requests/${requested.request.id}/decision`,
    200,
    owner,
    { decision: "approve", availabilityConfirmed: true },
  );
  const replacement = await pool.query(
    "select venue_kind, customer_venue_name, customer_venue_address, customer_venue_instructions from event_days where id=$1",
    [decision.request.replacementDayId],
  );
  assert.deepEqual(replacement.rows[0], {
    venue_kind: "customer_provided",
    customer_venue_name: "Hotel",
    customer_venue_address: "New Street",
    customer_venue_instructions: "private instructions",
  });
});

test("Planning moves preserve included, separate and private arrangements and selections", async () => {
  const { createIssue261Fixtures } =
    await import("./helpers/issue-261-fixtures.js");
  const f = await createIssue261Fixtures(db, pool);
  const catalog = await f.booking("scheduled", "catalog");
  const privateBooking = await f.booking("scheduled", "private-help");
  await db
    .insertInto("conversations")
    .values(
      [catalog, privateBooking].map((booking) => ({
        organizer_id: f.organizer.id,
        booking_request_id: booking.id,
        customer_id: f.customer.id,
      })),
    )
    .execute();
  const headers = {
    Cookie: f.manager.cookie,
    "X-Organizer-Id": f.organizer.id,
  };

  for (const [booking, day, mode, date] of [
    [catalog, catalog.first, "included", "2099-01-05"],
    [catalog, catalog.second, "separate", "2099-01-06"],
    [privateBooking, privateBooking.first, "customer_provided", "2099-01-07"],
  ] as const) {
    const state = await readWorkflow(booking.id, headers);

    const original = state.days.find((item) => item.id === day.id)!;

    const selection = async (id: string) => ({
      package: (
        await pool.query(
          "select package_id, package_version_id, added_by from event_days_package where event_day_id=$1",
          [id],
        )
      ).rows,
      venue: (
        await pool.query(
          "select venue_id, venue_version_id, added_by from event_days_venue where event_day_id=$1",
          [id],
        )
      ).rows,
      services: (
        await pool.query(
          "select service_id, service_version_id, added_by, requested_pax, requested_hours from event_days_services where event_day_id=$1 order by service_id",
          [id],
        )
      ).rows,
    });

    const before = await selection(day.id);

    const plan = {
      ...plannedDay(original, {
        date,
        startsAt: `${date}T08:00:00Z`,
        endsAt: `${date}T12:00:00Z`,
      }),
      services: original.services.map(
        ({ serviceId, requestedPax, requestedHours, notes }) => ({
          serviceId,
          ...(requestedPax !== null && { requestedPax }),
          ...(requestedHours !== null && { requestedHours }),
          ...(notes !== null && { notes }),
        }),
      ),
    };

    const moved = await changeWorkflow(booking.id, headers, state, {
      kind: "move_day",
      eventDayId: day.id,
      day:
        mode === "customer_provided"
          ? {
              ...plan,
              venueKind: "customer_provided",
              venueId: null,
              customerVenue: original.customerVenue!,
            }
          : { ...plan, venueKind: mode, venueId: original.venueId! },
    });

    const source = moved.days.find((item) => item.id === day.id)!;

    assert.equal(source.status, "moved");
    assert.ok(source.replacementEventDayId);
    assert.notEqual(source.replacementEventDayId, day.id);

    const replacement = moved.days.find(
      (item) => item.id === source.replacementEventDayId,
    )!;

    assert.equal(replacement.venueKind, mode);
    assert.equal(replacement.venueId, original.venueId);
    assert.deepEqual(replacement.customerVenue, original.customerVenue);
    assert.deepEqual(await selection(day.id), before);
    assert.deepEqual(await selection(replacement.id), before);
  }
});
