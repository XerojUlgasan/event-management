import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  dailyCapacityAcknowledgement,
  dailyCapacityWarning,
  isOverDailyLimit,
  unacknowledgedAdvisories,
  type DailyCapacityAdvisory,
} from "@event-management/contracts/daily-capacity";
import {
  confirmationStateSchema,
  confirmInquirySchema,
} from "@event-management/contracts/inquiry-confirmation";
import { inquiryWorkflowActionSchema } from "@event-management/contracts/inquiry-workflow";

const venueId = randomUUID();

function advisory(
  overrides: Partial<DailyCapacityAdvisory> = {},
): DailyCapacityAdvisory {
  const base = {
    venueId,
    venueName: "Hall",
    date: "2027-04-10",
    count: 3,
    limit: 3,
    projectedCount: 4,
  };
  const merged = { ...base, ...overrides };

  return { ...merged, acknowledgement: dailyCapacityAcknowledgement(merged) };
}

test("third booking at a limit of 3 does not warn; the fourth does", () => {
  const third = advisory({ count: 2, projectedCount: 3 });

  assert.equal(isOverDailyLimit(third), false);
  assert.deepEqual(unacknowledgedAdvisories([third], undefined), []);
  assert.equal(
    isOverDailyLimit(advisory({ count: 4, projectedCount: 4 })),
    false,
  );

  const fourth = advisory();

  assert.equal(isOverDailyLimit(fourth), true);
  assert.match(dailyCapacityWarning(fourth), /will bring the total to 4/);
  assert.equal(unacknowledgedAdvisories([fourth], undefined).length, 1);
  assert.deepEqual(
    unacknowledgedAdvisories([fourth], [fourth.acknowledgement]),
    [],
  );
  // A token issued for another count is stale and must warn again.
  assert.equal(
    unacknowledgedAdvisories([fourth], [third.acknowledgement]).length,
    1,
  );
});

test("confirmation and move contracts carry acknowledgement tokens", () => {
  const quotationId = randomUUID();

  assert.equal(confirmInquirySchema.safeParse({ quotationId }).success, true);
  assert.equal(
    confirmInquirySchema.safeParse({
      quotationId,
      acknowledgedDailyCapacity: ["token"],
    }).success,
    true,
  );

  const day = {
    date: "2027-04-10",
    startsAt: "2027-04-10T17:00:00.000Z",
    endsAt: "2027-04-10T18:00:00.000Z",
    guestCount: null,
    venueId: null,
    packageId: null,
    setup: null,
    notes: null,
    services: [],
  };

  assert.equal(
    inquiryWorkflowActionSchema.safeParse({
      kind: "move_day",
      eventDayId: randomUUID(),
      day,
    }).success,
    true,
  );
  assert.equal(
    inquiryWorkflowActionSchema.safeParse({
      kind: "move_day",
      eventDayId: randomUUID(),
      day,
      acknowledgedDailyCapacity: ["token"],
    }).success,
    true,
  );
});

test("confirmation state defaults daily capacity for older producers", () => {
  const state = confirmationStateSchema.parse({
    bookingRequestId: randomUUID(),
    timeZone: "Asia/Manila",
    canConfirm: false,
    readOnly: true,
    blockers: [],
    currentQuotation: null,
    confirmed: null,
  });

  assert.deepEqual(state.dailyCapacity, []);
});
