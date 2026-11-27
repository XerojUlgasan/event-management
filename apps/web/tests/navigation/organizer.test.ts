import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  organizerFromPath,
  organizerPath,
  unscopedPath,
} from "../../src/lib/navigation/organizer.ts";
import {
  allowedWorkspacePath,
  workspaceReturnPath,
} from "../../src/components/app/routes.ts";

test("scoped workspace paths preserve organizer and legacy routes remain global", () => {
  assert.equal(organizerFromPath("/garden/app/messages"), "garden");
  assert.equal(organizerFromPath("/app/messages"), null);
  assert.equal(organizerFromPath("/main"), null);
  assert.equal(
    organizerPath("/app/messages?conversation=1", "garden"),
    "/garden/app/messages?conversation=1",
  );
  assert.equal(
    unscopedPath("/garden/app/bookings/123", "garden"),
    "/app/bookings/123",
  );
  assert.equal(unscopedPath("/other/app/home", "garden"), "/other/app/home");
});

test("only the current organizer's admin may return to the branding document", () => {
  const admin = { role: "admin" };
  const customer = { role: "customer" };

  assert.equal(
    workspaceReturnPath(admin, "/amac/app/branding", "amac"),
    "/app/branding",
  );
  assert.equal(
    workspaceReturnPath(customer, "/amac/app/branding", "amac"),
    null,
  );
  assert.equal(workspaceReturnPath(admin, "/luna/app/branding", "amac"), null);
  assert.equal(workspaceReturnPath(admin, "/app/branding"), null);
  assert.equal(
    workspaceReturnPath(admin, "/main?view=organizer", "amac"),
    null,
  );
  assert.equal(allowedWorkspacePath(admin, "/app/branding"), false);
});

test("login return paths allow platform destinations and reject external paths", () => {
  const customer = { role: "customer" };
  assert.equal(
    workspaceReturnPath(customer, "/main?view=organizer&plan=studio"),
    "/main?view=organizer&plan=studio",
  );
  assert.equal(
    workspaceReturnPath(customer, "/app/messages?conversation=1"),
    "/app/messages?conversation=1",
  );
  assert.equal(workspaceReturnPath(customer, "//evil.test/main"), null);
  assert.equal(workspaceReturnPath(customer, "/app/../main"), null);
  assert.equal(workspaceReturnPath(customer, "/main\\@evil.test"), null);
});
