import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlatformSubscription } from "../../src/lib/data/salikha/platform.ts";
import {
  matchesSubscriptionFilter,
  platformSubscriptionStatus,
} from "../../src/lib/services/salikha/platform-subscriptions.ts";

const asOf = Date.parse("2026-12-05T05:00:00.000Z");

const starter = {
  organizerId: "saved-organizer",
  organizerName: "Saved Organizer",
  planCode: "starter",
  expiresAt: null,
} satisfies PlatformSubscription;

test("uses the saved expiry instant and inclusive 7- and 30-day windows", () => {
  const fixtures = [
    ["2026-12-05T04:59:59.999Z", "expired"],
    ["2026-12-05T05:00:00.000Z", "expired"],
    ["2026-12-05T05:00:00.001Z", "within-7"],
    ["2026-12-12T05:00:00.000Z", "within-7"],
    ["2026-12-12T05:00:00.001Z", "within-30"],
    ["2027-01-04T05:00:00.000Z", "within-30"],
    ["2027-01-04T05:00:00.001Z", "active"],
  ] as const;

  for (const [expiresAt, expected] of fixtures)
    assert.equal(
      platformSubscriptionStatus({ ...starter, expiresAt }, asOf),
      expected,
    );

  assert.equal(platformSubscriptionStatus(starter, asOf), "no-expiry");
  assert.equal(
    platformSubscriptionStatus({ ...starter, planCode: null }, asOf),
    "unassigned",
  );
});

test("the 30-day filter includes plans ending within seven days", () => {
  const row = { ...starter, status: "within-7" } as const;

  assert.equal(matchesSubscriptionFilter(row, "within-30"), true);
  assert.equal(matchesSubscriptionFilter(row, "expired"), false);
  assert.equal(
    matchesSubscriptionFilter({ ...row, status: "expired" }, "within-30"),
    false,
  );
});
