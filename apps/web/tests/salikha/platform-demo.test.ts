import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  createPlatformSeed,
  filterOrganizers,
  filterPlatformCases,
  getPlatformCounts,
  getSubscriptionStatus,
} from "../../src/demo/salikha/platform.ts";
import {
  getPlatformState,
  reviewOrganizer,
  setOrganizerAccess,
  setSubscription,
  subscribePlatformState,
  updatePlatformCase,
} from "../../src/lib/services/salikha/platform-demo.ts";

test("selectors include expiry boundaries and unresolved cases consistently", () => {
  const state = createPlatformSeed();
  const counts = getPlatformCounts(state);
  assert.equal(counts.expiringWithin7, 1);
  assert.equal(counts.expiringWithin30, 2);
  assert.equal(
    filterOrganizers(state.organizers, { subscription: "within-30" }).length,
    counts.expiringWithin30,
  );
  assert.equal(
    filterPlatformCases(state.cases, "unresolved").length,
    counts.openCases,
  );
  const item = state.organizers[1]!;
  assert.equal(
    getSubscriptionStatus({ ...item, expiresOn: "2026-12-04" }),
    "within-7",
  );
  assert.equal(
    getSubscriptionStatus({ ...item, expiresOn: "2026-12-11" }),
    "within-7",
  );
  assert.equal(
    getSubscriptionStatus({ ...item, expiresOn: "2027-01-03" }),
    "within-30",
  );
  assert.equal(
    getSubscriptionStatus({ ...item, expiresOn: "2026-12-03" }),
    "expired",
  );
  assert.equal(
    filterOrganizers(state.organizers, { search: "ASTER" })[0]?.id,
    "aster-events",
  );
});

test("browser mutations validate latest state, persist, notify and record linked audit", () => {
  const browser = new Window({ url: "https://example.test" });
  Object.assign(globalThis, { window: browser, Event: browser.Event });

  try {
    let notices = 0;

    const unsubscribe = subscribePlatformState(() => notices++);

    assert.strictEqual(getPlatformState(), getPlatformState());
    assert.throws(() =>
      setSubscription("aster-events", {
        operation: "assign",
        plan: "starter",
        expiresOn: "2026-02-30",
        reason: "Demo",
      }),
    );
    setSubscription("aster-events", {
      operation: "assign",
      plan: "starter",
      expiresOn: "2027-01-01",
      reason: "Demo assignment",
    });
    assert.throws(() =>
      setSubscription("aster-events", {
        operation: "assign",
        plan: "studio",
        expiresOn: "2027-02-01",
        reason: "Duplicate",
      }),
    );
    assert.throws(() =>
      setSubscription("aster-events", {
        operation: "extend",
        expiresOn: "2027-01-01",
        reason: "No extension",
      }),
    );
    setSubscription("aster-events", {
      operation: "extend",
      expiresOn: "2027-02-01",
      reason: "Extend",
    });
    setSubscription("dahlia-occasions", {
      operation: "renew",
      expiresOn: "2027-01-01",
      reason: "Renew",
    });
    reviewOrganizer("aster-events", "verified");
    assert.equal(getPlatformState().audit[0]?.reason, "Verified in the demo");
    assert.throws(() =>
      setOrganizerAccess("bloom-gatherings", "restricted", "", "case-001"),
    );
    assert.throws(() =>
      setOrganizerAccess("aster-events", "restricted", "Reason", "case-001"),
    );
    setOrganizerAccess(
      "bloom-gatherings",
      "restricted",
      "Review concern",
      "case-001",
    );
    assert.throws(() =>
      updatePlatformCase("case-001", { status: "resolved", reason: "Done" }),
    );
    updatePlatformCase("case-001", {
      status: "resolved",
      assignee: "Reviewer",
      outcome: "Reviewed",
      reason: "Concluded",
    });
    const state = getPlatformState();
    assert.equal(
      state.organizers.find((item) => item.id === "aster-events")?.expiresOn,
      "2027-02-01",
    );
    assert.equal(state.audit[0]?.caseId, "case-001");
    assert.equal(state.audit[0]?.actor, "Demo Super Admin");
    assert.equal(state.audit[1]?.caseId, "case-001");
    assert.equal(notices, 6);
    const stored = browser.localStorage.getItem(
      "salikha.platform-prototype.v1",
    )!;
    const external = JSON.parse(stored);
    external.organizers[0].profile.address = "Updated in another tab";
    browser.localStorage.setItem(
      "salikha.platform-prototype.v1",
      JSON.stringify(external),
    );
    setOrganizerAccess("bloom-gatherings", "allowed", "Review complete");
    assert.equal(
      getPlatformState().organizers[0]?.profile.address,
      "Updated in another tab",
    );
    unsubscribe();
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("blocked browser storage leaves sample records readable and reports failed writes", () => {
  const browser = new Window({ url: "https://example.test" });
  Object.defineProperty(browser, "localStorage", {
    get() {
      throw new Error("Storage blocked");
    },
  });
  Object.assign(globalThis, { window: browser });

  try {
    const before = getPlatformState();
    assert.equal(before.organizers[0]?.verification, "pending");
    assert.throws(
      () => reviewOrganizer("aster-events", "verified"),
      /Check browser storage settings/,
    );
    assert.strictEqual(getPlatformState(), before);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});
