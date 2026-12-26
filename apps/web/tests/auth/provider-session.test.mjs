import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("session checks distinguish failures and follow account changes on focus", async () => {
  const browser = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "Element",
    "Node",
    "Event",
    "MutationObserver",
  ])
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let response = 503;
  let profileId = "first";
  let deferred;
  globalThis.fetch = async () =>
    deferred
      ? await deferred
      : new Response(
          JSON.stringify(
            response === 200
              ? {
                  id: profileId,
                  role: "customer",
                  email: "example@example.test",
                }
              : { error: "unavailable" },
          ),
          { status: response, headers: { "content-type": "application/json" } },
        );
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-auth-test-"));

  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    plugins: [
      {
        name: "css-stub",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith(".css")) return id;
        },
        load(id) {
          if (id.endsWith(".css")) return "export default {}";
        },
      },
    ],
    ssr: {
      noExternal: [
        "@event-management/ui",
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
      ],
    },
    logLevel: "silent",
  });

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { NotificationProvider } = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL("../../../../packages/ui/src/index.ts", import.meta.url),
      ),
  );
  const { AuthProvider, useAuth } = await server.ssrLoadModule(
    "/src/lib/auth/AuthProvider.tsx",
  );
  let auth;
  function Observe() {
    auth = useAuth();

    return null;
  }
  const element = browser.document.createElement("div");
  browser.document.body.append(element);
  const root = createRoot(element);

  try {
    await act(async () => {
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(
            AuthProvider,
            { revalidateSignedOut: true },
            createElement(Observe),
          ),
        ),
      );
    });
    assert.equal(auth.sessionCheck, "unavailable");
    assert.notEqual(auth.error, "");
    response = 401;
    await act(async () => {
      await auth.refreshSession();
    });
    assert.equal(auth.sessionCheck, "unauthorized");
    assert.equal(auth.error, "");
    response = 200;
    await act(async () => {
      await auth.refreshSession();
    });
    assert.equal(auth.profile.id, "first");
    profileId = "second";
    await act(async () => {
      browser.dispatchEvent(new browser.Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(auth.profile.id, "second");
    let release;
    deferred = new Promise((resolve) => {
      release = resolve;
    });
    const stale = auth.refreshSession(true);
    deferred = null;
    profileId = "third";
    await act(async () => {
      await auth.refreshSession(true);
    });
    release(
      new Response(JSON.stringify({ id: "stale", role: "customer" }), {
        status: 200,
      }),
    );
    await assert.rejects(stale, /superseded/);
    assert.equal(auth.profile.id, "third");

    // Another tab's sign-out applies without focusing this tab, even when a
    // check that began earlier still reports the old account.
    deferred = new Promise((resolve) => {
      release = resolve;
    });
    const early = auth.refreshSession(true);
    const superseded = assert.rejects(early, /superseded/);
    deferred = null;
    response = 401;
    await act(async () => {
      browser.dispatchEvent(
        Object.assign(new browser.Event("storage"), {
          key: "clemora-signed-out",
          newValue: "signed-out",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    release(
      new Response(JSON.stringify({ id: "third", role: "customer" }), {
        status: 200,
      }),
    );
    await act(async () => superseded);
    assert.equal(auth.status, "signed-out");
    response = 200;
    await act(async () => {
      await auth.refreshSession();
    });
    assert.equal(auth.profile.id, "third");
    response = 503;
    await act(async () => {
      await auth.refreshSession().catch(() => {});
    });
    assert.equal(auth.sessionCheck, "unavailable");
    assert.equal(auth.profile.id, "third");
    response = 401;
    await act(async () => {
      await auth.refreshSession();
    });
    assert.equal(auth.sessionCheck, "unauthorized");
    assert.equal(auth.profile, null);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
    browser.close();
  }
});
