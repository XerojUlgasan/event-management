import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  LOGIN_CONTINUATION_COOKIE,
  LOGIN_PATH,
  decodeLoginContinuation,
  encodeLoginContinuation,
  forgetLoginContinuation,
  initializeLoginContinuation,
  loginContinuationClickScript,
  loginContinuationCookie,
  readStoredLoginContinuation,
  saveLoginContinuation,
} from "../../src/lib/navigation/login-continuation.ts";
import { loginRedirect } from "../../src/lib/server/auth/login-redirect.ts";

test("login continuation keeps only same-origin local destinations", () => {
  assert.equal(LOGIN_PATH, "/login");
  assert.equal(
    encodeLoginContinuation("/app/messages?conversation=private-id#thread"),
    "%2Fapp%2Fmessages%3Fconversation%3Dprivate-id%23thread",
  );
  assert.equal(
    decodeLoginContinuation(
      "%2Fapp%2Fmessages%3Fconversation%3Dprivate-id%23thread",
    ),
    "/app/messages?conversation=private-id#thread",
  );

  for (const value of [
    "https://example.com/app/home",
    "//example.com/app/home",
    "/app/\\example.com",
    "",
    null,
  ]) {
    assert.equal(
      encodeLoginContinuation(value as string | null),
      null,
      String(value),
    );
  }
});

test("login continuation cookie is short-lived and scoped to the same origin", () => {
  const cookie = loginContinuationCookie(
    "/app/organizers/inbox?conversation=private-id",
    true,
  );

  assert.match(cookie, new RegExp(`^${LOGIN_CONTINUATION_COOKIE}=`));
  assert.match(cookie, /Max-Age=300/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);
});

test("server protected redirects expose only the clean login location", () => {
  const response = loginRedirect(
    new URL("https://clemora.test/app/home"),
    "/app/home?filter=recent",
  );

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "/login");
  assert.match(
    response.headers.get("Set-Cookie") ?? "",
    /clemora-login-continuation=/,
  );
  assert.doesNotMatch(response.headers.get("Location") ?? "", /next=/);
});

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

function installNavigationType(type: string) {
  const fakePerformance = {
    getEntriesByType: (kind: string) =>
      kind === "navigation" ? [{ type }] : [],
  };

  Object.assign(globalThis, { performance: fakePerformance });
}

function clearContinuationGlobals() {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { performance?: unknown }).performance;
  delete (globalThis as { document?: unknown }).document;
}

test("login continuation persists stored state across navigations", () => {
  installNavigationType("navigate");
  installWindowStorage();

  saveLoginContinuation("/app/organizers");
  assert.equal(readStoredLoginContinuation(), "/app/organizers");
  // Changed: SPA navigation now preserves continuation instead of clearing it
  assert.equal(initializeLoginContinuation(null), "/app/organizers");
  assert.equal(readStoredLoginContinuation(), "/app/organizers");

  saveLoginContinuation("/app/organizers");
  installNavigationType("reload");
  assert.equal(initializeLoginContinuation(null), "/app/organizers");

  saveLoginContinuation("https://example.com/app/home");
  assert.equal(initializeLoginContinuation(null), null);
  assert.equal(readStoredLoginContinuation(), null);
  clearContinuationGlobals();
});

test("initializeLoginContinuation keeps an initial server continuation", () => {
  installWindowStorage();

  assert.equal(
    initializeLoginContinuation("/app/organizers?setup=1"),
    "/app/organizers?setup=1",
  );
  assert.equal(readStoredLoginContinuation(), "/app/organizers?setup=1");
  clearContinuationGlobals();
});

test("forgetLoginContinuation clears the cookie and the stored continuation", () => {
  let cookie = "";

  const fakeDocument = {
    set cookie(value: string) {
      cookie = value;
    },
  };

  Object.assign(globalThis, { document: fakeDocument });
  installWindowStorage();
  saveLoginContinuation("/app/organizers");

  forgetLoginContinuation();

  assert.match(cookie, /^clemora-login-continuation=; Max-Age=0/);
  assert.equal(readStoredLoginContinuation(), null);
  clearContinuationGlobals();
});

function ensureGlobalPerformance() {
  if (typeof globalThis.performance === "undefined") {
    Object.assign(globalThis, {
      performance: { now: () => 0 },
    });
  }
}

function createLoginContinuationClickWindow(markup: string) {
  ensureGlobalPerformance();
  const browser = new Window({ url: "http://localhost/" });
  const container = browser.document.createElement("div");
  container.innerHTML = markup;
  browser.document.body.appendChild(container);

  new Function("window", "document", "location", loginContinuationClickScript)(
    browser,
    browser.document,
    browser.location,
  );

  return { browser, container };
}

test("login continuation click script stores the destination for login links", () => {
  const { browser, container } = createLoginContinuationClickWindow(
    '<span class="contents" data-login-destination="/app/organizers"><a href="/login">Open my workspace</a></span>',
  );

  const anchor = container.querySelector("a");
  assert.ok(anchor);
  anchor.dispatchEvent(
    new browser.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    }),
  );

  assert.ok(
    browser.document.cookie.includes(
      `${LOGIN_CONTINUATION_COOKIE}=${encodeURIComponent("/app/organizers")}`,
    ),
  );

  browser.close();
});

test("login continuation click script ignores prevented and non-login clicks", () => {
  const { browser, container } = createLoginContinuationClickWindow(
    '<span class="contents" data-login-destination="/app/organizers"><a href="/login">Open my workspace</a></span>',
  );

  const anchor = container.querySelector("a");
  assert.ok(anchor);
  const event = new browser.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  anchor.addEventListener("click", (clickEvent) => {
    clickEvent.preventDefault();
  });
  anchor.dispatchEvent(event);

  assert.doesNotMatch(browser.document.cookie, /clemora-login-continuation=/);

  const other = createLoginContinuationClickWindow(
    '<span data-login-destination="/app/organizers"><a href="/organizers">Browse</a></span>',
  );
  const otherAnchor = other.container.querySelector("a");
  assert.ok(otherAnchor);
  otherAnchor.dispatchEvent(
    new other.browser.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    }),
  );

  assert.doesNotMatch(
    other.browser.document.cookie,
    /clemora-login-continuation=/,
  );

  browser.close();
  other.browser.close();
});
