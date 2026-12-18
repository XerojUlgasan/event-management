import assert from "node:assert/strict";
import { test } from "node:test";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  visibleWorkflowChecks,
  workflowChecks,
} from "../src/services/booking-requests/inquiry-workflow-scope.js";

const day = (id: string): BookingEventDay => ({
  id,
  date: "2099-12-05",
  startsAt: "2099-12-05T01:00:00.000Z",
  endsAt: "2099-12-05T04:00:00.000Z",
  endDate: "2099-12-05",
  guestCount: 20,
  venueId: null,
  venueName: null,
  packageId: "00000000-0000-4000-8000-000000000003",
  packageName: null,
  packageMaxGuests: null,
  setup: null,
  notes: null,
  services: [],
  status: "requested",
  replacementEventDayId: null,
  updatedAt: "2099-01-01T00:00:00.000Z",
});

test("feasibility is day scoped, stale only for affected checks, and has no budget gate", () => {
  const first = day("00000000-0000-4000-8000-000000000001");
  const second = {
    ...day("00000000-0000-4000-8000-000000000002"),
    date: "2099-12-06",
  };
  const context = { days: [first, second], timeZone: "Asia/Manila" };

  const reviewed = workflowChecks(context, []).map((check) => ({
    ...check,
    status: "works" as const,
    checkedBy: first.id,
    checkedAt: first.updatedAt,
  }));

  const updated = { ...context, days: [{ ...first, guestCount: 50 }, second] };
  const result = workflowChecks(updated, reviewed);
  assert.ok(result.every((check) => check.group !== ("budget" as string)));
  assert.ok(
    result
      .filter((check) => check.eventDayId === second.id)
      .every((check) => !check.stale),
  );
  assert.equal(
    result.find(
      (check) =>
        check.eventDayId === first.id && check.group === "venue_and_setup",
    )?.stale,
    true,
  );
  assert.deepEqual(
    visibleWorkflowChecks(updated, result).map(({ group }) => group),
    ["date_and_crew", "date_and_crew"],
  );
});
