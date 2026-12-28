import assert from "node:assert/strict";
import { test } from "node:test";
import { requestedDayReadinessError } from "../src/services/booking-requests/requested-day-times.js";

test("day decisions require a complete schedule on the booking date", () => {
  const timeZone = "Asia/Manila";
  const day = {
    date: "2099-12-05",
    startsAt: "2099-12-05T14:00:00Z",
    endsAt: "2099-12-05T19:00:00Z",
  };
  assert.equal(requestedDayReadinessError(day, timeZone), null);
  assert.equal(
    requestedDayReadinessError({ ...day, startsAt: null }, timeZone),
    "Enter the start time.",
  );
  assert.equal(
    requestedDayReadinessError({ ...day, endsAt: null }, timeZone),
    "Enter the end time.",
  );
  assert.match(
    requestedDayReadinessError(
      { ...day, startsAt: "2099-12-04T10:00:00Z" },
      timeZone,
    )!,
    /Start must match/,
  );
});
