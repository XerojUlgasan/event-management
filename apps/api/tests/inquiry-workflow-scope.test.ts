import assert from "node:assert/strict";
import test from "node:test";
import {
  eventDayPlanSchema,
  eventDayScopeSchema,
  type InquiryCheck,
} from "@event-management/contracts/inquiry-workflow";
import type { PlanningDay } from "../src/data/booking-requests/list-booking-event-days.js";
import {
  visibleWorkflowChecks,
  workflowChecks,
} from "../src/services/booking-requests/inquiry-workflow-scope.js";

const first: PlanningDay = {
  id: "first",
  date: "2099-12-20",
  startsAt: "2099-12-20T14:00:00.000Z",
  endsAt: "2099-12-20T18:00:00.000Z",
  endDate: "2099-12-21",
  status: "requested",
  replacementEventDayId: null,
  venueId: null,
  venueName: "Garden Hall",
  venueDetails: "Indoor",
  setup: "Ceremony",
  services: [
    {
      serviceId: null,
      name: "Photography",
      hours: 4,
      notes: null,
      included: false,
      updatedAt: null,
    },
  ],
};

const second: PlanningDay = {
  ...first,
  id: "second",
  date: "2099-12-21",
  startsAt: "2099-12-21T08:00:00.000Z",
  endsAt: "2099-12-21T10:00:00.000Z",
  endDate: "2099-12-21",
};

const context = {
  days: [first, second],
  timeZone: "Asia/Manila",
  resolvedDetails: { guestCount: 10, budget: "PHP 25,000" },
  servicePreferences: [],
};

test("planning accepts whole hours while historical scope retains fractional hours", () => {
  const serviceId = "00000000-0000-4000-8000-000000000001";
  const day = {
    ...first,
    id: "00000000-0000-4000-8000-000000000002",
    services: [{ ...first.services[0]!, serviceId, hours: 2.5 }],
  };
  const scope = eventDayScopeSchema.parse(day);
  assert.deepEqual(scope.services, [
    { serviceId, name: "Photography", hours: 2.5 },
  ]);
  const plan = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    venueId: day.venueId,
    venueName: day.venueName,
    venueDetails: day.venueDetails,
    setup: day.setup,
    services: [{ serviceId, name: "Photography", hours: 2.5, notes: null }],
  };
  assert.equal(eventDayPlanSchema.safeParse(plan).success, false);
  assert.equal(
    eventDayPlanSchema.safeParse({
      ...plan,
      services: [{ serviceId, name: "Photography", hours: 3, notes: null }],
    }).success,
    true,
  );
});

const reviewed = workflowChecks(context, []).map((check): InquiryCheck => ({
  ...check,
  status: "works",
  checkedAt: "2099-12-19T00:00:00.000Z",
}));

function staleChecks(days: PlanningDay[]) {
  return workflowChecks({ ...context, days }, reviewed)
    .filter((check) => check.stale)
    .map(({ dayId, group }) => [dayId, group]);
}

test("event day checks retain decisions only for the associated inputs", () => {
  assert.deepEqual(staleChecks([{ ...first, venueName: "Hall B" }, second]), [
    ["first", "venue_and_setup"],
  ]);
  assert.deepEqual(
    staleChecks([
      first,
      { ...second, services: [{ ...second.services[0]!, hours: 3 }] },
    ]),
    [["second", "services"]],
  );
  assert.deepEqual(
    staleChecks([{ ...first, endsAt: "2099-12-20T19:00:00.000Z" }, second]),
    [
      ["first", "date_and_crew"],
      ["first", "venue_and_setup"],
      ["first", "services"],
    ],
  );
  assert.ok(
    reviewed[0]?.scope.some(
      ({ label, value }) => label === "End date" && value === "2099-12-21",
    ),
  );
});

test("the booking has one budget check and unchecked new days remain independent", () => {
  const days = [...context.days, { ...second, id: "third" }];
  const checks = workflowChecks({ ...context, days }, reviewed);
  assert.equal(
    checks.filter(({ group, dayId }) => group === "budget" && dayId === null)
      .length,
    1,
  );
  assert.ok(
    checks
      .filter(({ dayId }) => dayId === "third")
      .every(({ status }) => status === "unchecked"),
  );
});

test("original preferences never add a check to a day without an assignment", () => {
  const noAssignments = {
    venueId: null,
    venueName: null,
    venueDetails: null,
    setup: null,
    services: [],
  };
  const venueOnly = { ...first, services: [] };
  const servicesOnly = {
    ...second,
    ...noAssignments,
    services: second.services,
  };
  const preferred = {
    ...context,
    hasPackage: true,
    hasVenuePreference: true,
    servicePreferences: first.services,
  };

  const checks = (days: PlanningDay[]) => {
    const scope = { ...preferred, days };

    return visibleWorkflowChecks(scope, workflowChecks(scope, reviewed)).map(
      ({ dayId, group }) => [dayId, group],
    );
  };

  assert.deepEqual(checks([venueOnly, servicesOnly]), [
    ["first", "date_and_crew"],
    ["first", "venue_and_setup"],
    ["second", "date_and_crew"],
    ["second", "services"],
    [null, "budget"],
  ]);
  assert.deepEqual(checks([{ ...first, ...noAssignments }, servicesOnly]), [
    ["first", "date_and_crew"],
    ["second", "date_and_crew"],
    ["second", "services"],
    [null, "budget"],
  ]);
  assert.deepEqual(
    checks([
      { ...first, ...noAssignments },
      { ...second, ...noAssignments },
    ]),
    [
      ["first", "date_and_crew"],
      ["second", "date_and_crew"],
      [null, "budget"],
    ],
  );
});
