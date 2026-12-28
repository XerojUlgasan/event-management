import { strict as assert } from "node:assert";
import { test } from "node:test";
import { requiredSubscriptionAction } from "../src/middleware/subscription.js";

test("subscription route exceptions are explicit and writes default to manage", () => {
  const cases: Array<[string, string, string | null]> = [
    ["GET", "/v1/organizer-operations/overview", null],
    ["POST", "/v1/admin/conversations/123/read", null],
    ["POST", "/v1/admin/conversations/123/messages", "message"],
    ["POST", "/v1/organizer-operations/conversations/123/messages", "message"],
    [
      "POST",
      "/v1/organizer-workspaces/test/conversations/123/messages",
      "message",
    ],
    ["POST", "/v1/organizer-operations/subscription/checkout", "renew"],
    ["POST", "/v1/organizer-operations/new-route", "manage"],
    ["DELETE", "/v1/admin/conversations/123/messages", "manage"],
  ];

  for (const [method, path, expected] of cases)
    assert.equal(
      requiredSubscriptionAction(method, path),
      expected,
      `${method} ${path}`,
    );
});
