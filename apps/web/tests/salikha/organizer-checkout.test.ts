import assert from "node:assert/strict";
import { test } from "node:test";
import type { DemoOrganizer } from "../../src/demo/salikha/organizers.ts";
import {
  hasActiveSlugHold,
  publishingProblem,
  slugHoldDuration,
  slugProblem,
} from "../../src/lib/services/salikha/organizer-checkout.ts";

const organizer: DemoOrganizer = {
  id: "draft-business",
  name: "Draft Business",
  slug: null,
  preferredSlug: "draft-business",
  tagline: "",
  description: "",
  location: "",
  image: "",
  verification: "draft",
  verificationNote: "",
  plan: null,
  pendingPlan: null,
  slugHoldUntil: null,
  published: false,
  suspended: false,
  activity: [],
};

test("a candidate address must have a valid format and no competing claim", () => {
  const claimed = { ...organizer, id: "other-business", slug: "book-events" };

  assert.match(
    slugProblem([claimed], organizer.id, "bad--slug", 0) ?? "",
    /lowercase/,
  );
  assert.match(
    slugProblem([claimed], organizer.id, "book-events", 0) ?? "",
    /claimed/,
  );
  assert.equal(slugProblem([claimed], claimed.id, "book-events", 0), null);
});

test("pending checkout holds the candidate until expiry and does not replace the current claim", () => {
  const holder: DemoOrganizer = {
    ...organizer,
    id: "other-business",
    slug: "original-address",
    preferredSlug: "next-address",
    pendingPlan: "studio",
    slugHoldUntil: slugHoldDuration,
  };

  assert.equal(hasActiveSlugHold(holder, slugHoldDuration - 1), true);
  assert.equal(hasActiveSlugHold(holder, slugHoldDuration), false);
  assert.match(
    slugProblem([holder], organizer.id, "next-address", slugHoldDuration - 1) ??
      "",
    /held/,
  );
  assert.equal(
    slugProblem([holder], organizer.id, "next-address", slugHoldDuration),
    null,
  );
  assert.match(
    slugProblem([holder], organizer.id, "original-address", slugHoldDuration) ??
      "",
    /claimed/,
  );
});

test("publishing requires approval, an active plan, a claimed address and active access", () => {
  const eligible = {
    ...organizer,
    verification: "approved",
    plan: "starter",
    slug: "draft-business",
  } as const;

  assert.equal(publishingProblem(eligible), null);
  assert.match(
    publishingProblem({ ...eligible, suspended: true }) ?? "",
    /suspended/,
  );
  assert.match(
    publishingProblem({ ...eligible, verification: "pending" }) ?? "",
    /verification/,
  );
  assert.match(publishingProblem({ ...eligible, plan: null }) ?? "", /plan/);
  assert.match(publishingProblem({ ...eligible, slug: null }) ?? "", /address/);
});
