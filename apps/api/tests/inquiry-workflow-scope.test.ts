import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  inquiryWorkflowSchema,
  saveInquiryWorkflowSchema,
  type InquiryCheck,
  type InquiryConsultation,
} from "@event-management/contracts/inquiry-workflow";
import {
  applyConsultation,
  consultationInstant,
} from "../src/services/booking-requests/inquiry-workflow-consultations.js";
import {
  resolvedWorkflowScope,
  submittedWorkflowScope,
  workflowChecks,
} from "../src/services/booking-requests/inquiry-workflow-scope.js";

const booking = {
  eventType: "Reception",
  timeZone: "Asia/Manila",
  requestedDays: [
    {
      date: "2099-12-05",
      startsAt: "2099-12-05T10:00:00Z",
      endsAt: "2099-12-05T18:00:00Z",
    },
  ],
  packageName: "New catalog name",
  inquiryDetails: {
    venue: null,
    venuePreference: "Hilltop Pavilion",
    package: { name: "Garden reception" },
    budget: "PHP 40,000",
    guestCount: 22,
    dateFlexible: false,
    datePreference: null,
  },
  requestedServices: [
    { name: "Lighting", hours: 3, notes: "Warm colors" },
    {
      name: "Sound",
      hours: null,
      notes: null,
      origin: "admin" as const,
      offer: {
        hourlyRatePesos: 500,
        fixedPricePesos: 1200,
        includedHours: 3,
        totalHours: 4,
      },
    },
  ],
};

const submitted = submittedWorkflowScope(booking);

const checks = workflowChecks(booking, submitted, {}, []);

const checked: InquiryCheck[] = checks.map((check) => ({
  ...check,
  checkedAt: "2026-01-01T12:00:00.000Z",
  status: "works",
}));

const request = (action: unknown) =>
  saveInquiryWorkflowSchema.safeParse({
    requestId: randomUUID(),
    expectedRevision: 0,
    action,
  });

test("agreement retains explicit values, clears nulls and inherits only omitted inputs", () => {
  assert.deepEqual(submitted, {
    eventDate: "2099-12-05",
    startTime: "18:00",
    endTime: "02:00",
    timeZone: booking.timeZone,
    guestCount: 22,
    venue: "Hilltop Pavilion",
    packageName: "Garden reception",
    services: "Lighting (3 h)",
    budget: "PHP 40,000",
  });
  const scope = { guestCount: 22, timeZone: null, eventDate: null };
  const action = { kind: "record_agreement", scope };
  assert.deepEqual(request(action).data?.action, action);
  assert.deepEqual(resolvedWorkflowScope(booking, scope), {
    ...submitted,
    ...scope,
  });
  assert.equal(
    request({ ...action, scope: { timeZone: "Invalid/Zone" } }).success,
    false,
  );
  assert.equal(request({ ...action, scope: {} }).success, false);
  assert.equal(
    request({ ...action, scope: { timeZone: "Europe/Berlin" } }).success,
    true,
  );
});

test("only affected completed checks become stale and keep the checked values until rechecked", () => {
  assert.ok(
    checks.every((check) => check.status === "unchecked" && !check.stale),
  );

  const flags = (rows: InquiryCheck[]) => rows.map((check) => check.stale);

  const guests = workflowChecks(
    booking,
    submitted,
    { guestCount: 30 },
    checked,
  );
  assert.deepEqual(flags(guests), [false, true, true]);
  assert.deepEqual(guests[1]?.scope, checked[1]?.scope);
  assert.deepEqual(
    flags(workflowChecks(booking, submitted, { guestCount: 22 }, guests)),
    [false, true, true],
  );
  assert.deepEqual(
    flags(workflowChecks(booking, submitted, { guestCount: 22 }, checked)),
    [false, false, false],
  );
  assert.deepEqual(
    flags(workflowChecks(booking, submitted, { timeZone: null }, checked)),
    [true, true, false],
  );
  assert.deepEqual(
    flags(
      workflowChecks(
        booking,
        submitted,
        { setupWindow: "Before noon" },
        checked,
      ),
    ),
    [false, true, false],
  );
  assert.deepEqual(
    flags(
      workflowChecks(
        booking,
        submitted,
        { commitments: "Stage ready" },
        checked,
      ),
    ),
    [true, false, true],
  );
  const unchecked = workflowChecks(
    booking,
    submitted,
    { eventDate: null },
    checks,
  );
  assert.deepEqual(flags(unchecked), [false, false, false]);
  assert.equal(
    unchecked[0]?.scope.find((row) => row.label === "Date")?.value,
    "Not provided",
  );

  const afterWithdrawal = {
    ...booking,
    requestedServices: booking.requestedServices.slice(0, 1),
  };
  assert.deepEqual(
    flags(
      workflowChecks(
        afterWithdrawal,
        submittedWorkflowScope(afterWithdrawal),
        {},
        checked,
      ),
    ),
    [false, false, true],
  );
  const differentTime = {
    ...booking,
    requestedDays: [
      { ...booking.requestedDays[0]!, startsAt: "2099-12-05T11:00:00Z" },
    ],
  };
  assert.deepEqual(
    flags(
      workflowChecks(
        differentTime,
        submittedWorkflowScope(differentTime),
        {},
        checked,
      ),
    ),
    [true, true, false],
  );
});

test("checks distinguish same-day and overnight intervals with identical wall clocks", () => {
  const day = {
    date: "2099-12-05",
    startsAt: "2099-12-05T02:00:00Z",
    endsAt: "2099-12-05T04:00:00Z",
  };
  const short = { ...booking, requestedDays: [day] };
  const long = {
    ...booking,
    requestedDays: [{ ...day, endsAt: "2099-12-06T04:00:00Z" }],
  };
  const original = submittedWorkflowScope(short);

  const previous = workflowChecks(short, original, {}, []).map((row) => ({
    ...row,
    status: "works" as const,
  }));

  assert.deepEqual(submittedWorkflowScope(long), original);
  assert.deepEqual(
    workflowChecks(long, original, {}, previous).map((check) => check.stale),
    [true, true, false],
  );
  const [moved] = workflowChecks(
    long,
    original,
    { eventDate: "2099-12-09" },
    [],
  );
  assert.equal(
    moved.scope.find((row) => row.label === "Overnight start dates")?.value,
    "2099-12-09",
  );
});

test("multi-day and flexible checks do not restore dates after an explicit clear", () => {
  const multi = {
    ...booking,
    requestedDays: [
      ...booking.requestedDays,
      { date: "2099-12-08", startsAt: null, endsAt: null },
    ],
  };
  const original = submittedWorkflowScope(multi);
  const initial = workflowChecks(multi, original, {}, []);
  assert.equal(
    initial[0]?.scope.find(({ label }) => label === "Date")?.value,
    "2099-12-05 (18:00–02:00), 2099-12-08",
  );
  assert.equal(
    resolvedWorkflowScope(multi, { eventDate: "2099-12-05" }).startTime,
    "18:00",
  );
  const flexible = {
    ...booking,
    requestedDays: null,
    inquiryDetails: {
      ...booking.inquiryDetails,
      dateFlexible: true,
      datePreference: "Any Saturday",
    },
  };

  for (const source of [multi, flexible]) {
    const [crew] = workflowChecks(
      source,
      submittedWorkflowScope(source),
      { eventDate: null },
      [],
    );
    assert.equal(
      crew?.scope.find(({ label }) => label === "Date")?.value,
      "Not provided",
    );
    assert.ok(!crew?.scope.some(({ label }) => label === "Date preference"));
  }
});

test("appointment wall time resolves in its own zone and rejects missing and repeated hours", () => {
  assert.equal(
    consultationInstant(
      "2026-12-20",
      "10:00",
      "America/Los_Angeles",
    )?.toISOString(),
    "2026-12-20T18:00:00.000Z",
  );
  assert.equal(
    consultationInstant("2026-03-08", "02:30", "America/Los_Angeles"),
    null,
  );
  assert.equal(
    consultationInstant("2026-11-01", "01:30", "America/Los_Angeles"),
    null,
  );
  assert.equal(
    consultationInstant("2026-03-08", "00:00", "Asia/Manila")?.toISOString(),
    "2026-03-07T16:00:00.000Z",
  );
});

test("appointment actions require the intended ID and never publish private decisions", () => {
  const call: InquiryConsultation = {
    id: randomUUID(),
    kind: "call",
    date: "2099-12-03",
    time: "10:00",
    timeZone: "Asia/Manila",
    location: "https://meet.example.test/one",
    decisions: null,
    status: "scheduled",
  };
  const visit = {
    ...call,
    kind: "visit",
    id: randomUUID(),
    time: "15:00",
    location: "Garden reception hall",
  };
  const state = inquiryWorkflowSchema.parse({
    revision: 1,
    bookingRevision: "2026-01-01T00:00:00.000001Z",
    timeZone: "America/Los_Angeles",
    terminalState: null,
    confirmedAt: null,
    closedAt: null,
    followUp: null,
    history: [],
    historyNextCursor: null,
    consultations: [call, visit],
    agreedDetails: {},
    submittedScope: submitted,
    resolvedDetails: submitted,
    checks,
  });
  const details = {
    type: call.kind,
    date: call.date,
    time: "11:00",
    location: call.location,
  };
  const add = { kind: "schedule_consultation" as const, ...details };
  assert.equal(request({ ...add, consultationId: call.id }).success, false);
  const move = { kind: "reschedule_consultation" as const, ...details };
  const outcome = {
    kind: "record_consultation_outcome" as const,
    decisions: "Private decision",
    nextAction: "Confirm access",
    dueOn: null,
  };

  for (const action of [
    move,
    { kind: "cancel_consultation" as const },
    outcome,
  ]) {
    assert.equal(request(action).success, false);
    assert.equal(request({ ...action, consultationId: call.id }).success, true);
    const missing = applyConsultation(state, {
      ...action,
      consultationId: randomUUID(),
    });
    assert.ok(missing && "error" in missing);
  }

  const moved = applyConsultation(state, { ...move, consultationId: call.id });
  assert.ok(moved && "milestone" in moved);
  assert.equal(moved.consultationChange?.appointment.id, call.id);
  assert.equal(moved.consultationChange?.appointment.timeZone, call.timeZone);
  assert.match(moved.milestone!.body, /Previously.*10:00/);
  const cancelled = applyConsultation(state, {
    kind: "cancel_consultation",
    consultationId: visit.id,
  });
  assert.ok(cancelled && "milestone" in cancelled);
  assert.match(cancelled.milestone!.body, /Garden reception hall/);
  assert.doesNotMatch(cancelled.milestone!.body, /meet.example.test/);
  const completed = applyConsultation(state, {
    ...outcome,
    consultationId: call.id,
  });
  assert.ok(completed && "consultationChange" in completed);
  assert.equal(
    completed.consultationChange?.appointment.decisions,
    outcome.decisions,
  );
  assert.equal(completed.milestone, undefined);
  assert.equal(state.followUp?.action, outcome.nextAction);
  assert.equal(state.followUp?.dueOn, null);
});
