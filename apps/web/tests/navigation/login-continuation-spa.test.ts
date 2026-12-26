import assert from "node:assert/strict";
import test from "node:test";
import {
  initializeLoginContinuation,
  readStoredLoginContinuation,
  saveLoginContinuation,
} from "../../src/lib/navigation/login-continuation.ts";

function installWindowStorage() {
  const store = new Map<string, string>();

  const storage = {
    getItem: (key: string) => (store.has(key) ? store.get(key) : null),
    setItem: (key: string, value: string) => {
      store.set(String(key), String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };

  Object.assign(globalThis, { window: { sessionStorage: storage } });

  return storage;
}

function clearContinuationGlobals() {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { performance?: unknown }).performance;
  delete (globalThis as { document?: unknown }).document;
}

test("SPA navigation preserves continuation in sessionStorage", () => {
  installWindowStorage();

  // Simulate server providing initial continuation (user redirected from protected page)
  const result1 = initializeLoginContinuation("/app/events");
  assert.equal(result1, "/app/events");
  assert.equal(
    readStoredLoginContinuation(),
    "/app/events",
    "Should save to storage",
  );

  // Simulate SPA navigation back to /login without reload (no initial value from server)
  const result2 = initializeLoginContinuation(null);
  assert.equal(
    result2,
    "/app/events",
    "Should restore from storage on SPA navigation",
  );
  assert.equal(
    readStoredLoginContinuation(),
    "/app/events",
    "Should NOT clear storage on SPA navigation",
  );

  clearContinuationGlobals();
});

test("SPA navigation with no stored continuation returns null", () => {
  installWindowStorage();

  // Fresh /login visit with no continuation
  const result = initializeLoginContinuation(null);
  assert.equal(result, null);
  assert.equal(readStoredLoginContinuation(), null);

  clearContinuationGlobals();
});

test("Invalid stored continuation is cleared", () => {
  installWindowStorage();

  // Manually corrupt storage
  saveLoginContinuation("https://external.com/attack");

  const result = initializeLoginContinuation(null);
  assert.equal(result, null, "Should reject external URL");
  assert.equal(
    readStoredLoginContinuation(),
    null,
    "Should clear invalid continuation",
  );

  clearContinuationGlobals();
});

test("Server continuation overrides stored continuation", () => {
  installWindowStorage();

  // Old continuation in storage
  saveLoginContinuation("/app/old-path");
  assert.equal(readStoredLoginContinuation(), "/app/old-path");

  // Server provides new continuation
  const result = initializeLoginContinuation("/app/new-path");
  assert.equal(
    result,
    "/app/new-path",
    "Should use server continuation when provided",
  );
  assert.equal(
    readStoredLoginContinuation(),
    "/app/new-path",
    "Should update storage with new continuation",
  );

  clearContinuationGlobals();
});
