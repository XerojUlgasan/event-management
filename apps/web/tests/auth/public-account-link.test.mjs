import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("public sign-in uses the selected workspace destination and preserves storefront entry", async () => {
  const browser = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
  ])
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-account-test-"));

  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    logLevel: "silent",
    plugins: [
      {
        name: "account-link-test-stubs",
        enforce: "pre",
        resolveId(id, importer) {
          if (
            importer?.endsWith("/PublicAccountLink.tsx") &&
            id === "@event-management/ui"
          )
            return "\0ui-stub";

          if (
            importer?.endsWith("/PublicAccountLink.tsx") &&
            id === "./AuthDialog"
          )
            return "\0auth-dialog-stub";

          if (
            importer?.endsWith("/PublicAccountLink.tsx") &&
            id === "../../lib/auth/AuthProvider"
          )
            return "\0auth-provider-stub";
        },
        load(id) {
          if (id === "\0ui-stub")
            return "export function NotificationProvider({ children }) { return children; }";

          if (id === "\0auth-dialog-stub")
            return "export function AuthDialog(props) { globalThis.accountDialog = props; return null; }";

          if (id === "\0auth-provider-stub")
            return "export function useAuth() { return { profile: globalThis.accountProfile ?? null }; } export function AuthProvider({ children }) { return children; }";
        },
      },
    ],
    ssr: { noExternal: ["@event-management/ui"] },
  });

  const { act, createElement } = await import("react");
  const { renderToString } = await import("react-dom/server");
  const { createRoot } = await import("react-dom/client");
  const { AccountLink } = await server.ssrLoadModule(
    "/src/components/auth/PublicAccountLink.tsx",
  );
  assert.match(
    renderToString(createElement(AccountLink)),
    /data-login-dialog="pending"/,
  );
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  let assigned;

  try {
    // Keep React's browser globals while observing the app's navigation request.
    const originalWindow = globalThis.window;
    async function open(props = {}) {
      globalThis.accountDialog = undefined;
      await act(async () => {
        root.render(createElement(AccountLink, props));
      });
      await act(async () => {
        container.querySelector("a").dispatchEvent(
          new browser.MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      });
      assert.ok(globalThis.accountDialog);
    }
    async function authenticate(profile, workspace) {
      assigned = undefined;
      globalThis.window = {
        location: {
          assign: (path) => {
            assigned = path;
          },
        },
        localStorage: originalWindow.localStorage,
      };

      try {
        await act(async () => {
          globalThis.accountDialog.onAuthenticated(profile, workspace);
        });
      } finally {
        globalThis.window = originalWindow;
      }
    }
    await open();
    assert.equal(globalThis.accountDialog.showWorkspaceSelector, true);
    await authenticate({ role: "customer" }, "customer");
    assert.equal(assigned, "/app/events");
    await authenticate({ role: "customer" }, "organizer");
    assert.equal(assigned, "/app/organizers");
    await authenticate({ role: "admin" }, "customer");
    assert.equal(assigned, "/app/overview");
    await authenticate({ role: "super_admin" }, "organizer");
    assert.equal(assigned, "/app/platform");
    await act(async () => {
      globalThis.accountDialog.onClose();
    });
    await open({
      customerHref: "/app/home?organizer=test",
    });
    assert.equal(globalThis.accountDialog.showWorkspaceSelector, true);
    assert.equal(
      container.querySelector("a").getAttribute("data-login-destination"),
      "/app/home?organizer=test",
    );
    assert.equal(
      container.querySelector("a").getAttribute("data-login-dialog"),
      "ready",
    );
    assert.equal(globalThis.accountDialog.initialWorkspace, "customer");
    await authenticate({ role: "customer" }, "customer");
    assert.equal(assigned, "/app/home?organizer=test");
    await authenticate({ role: "customer" }, "organizer");
    assert.equal(assigned, "/app/organizers");
    await authenticate({ role: "admin" }, "customer");
    assert.equal(assigned, undefined);
    assert.equal(container.querySelector("a").textContent, "Sign in");
    globalThis.accountProfile = { role: "customer" };
    await act(async () => {
      root.render(
        createElement(AccountLink, {
          customerHref: "/app/home?organizer=test",
          loginDestination: "/app/organizers?setup=1",
        }),
      );
    });
    const accountAnchor = container.querySelector("a");
    assert.equal(accountAnchor.textContent, "Account");
    assert.equal(
      accountAnchor.getAttribute("href"),
      "/app/home?organizer=test",
    );
    assert.equal(accountAnchor.getAttribute("data-login-destination"), null);
    globalThis.accountProfile = null;
    await open({
      loginDestination: "/app/organizers?setup=1",
    });
    assert.equal(globalThis.accountDialog.showWorkspaceSelector, true);
    const loginAnchor = container.querySelector("a");
    assert.equal(
      loginAnchor.getAttribute("data-login-destination"),
      "/app/organizers?setup=1",
    );
    assert.equal(loginAnchor.getAttribute("href"), "/login");
    assert.equal(globalThis.accountDialog.initialWorkspace, "organizer");
    await authenticate({ role: "customer" }, "organizer");
    assert.equal(assigned, "/app/organizers?setup=1");
    await authenticate({ role: "customer" }, "customer");
    assert.equal(assigned, "/app/events");
    await open({
      loginDestination: "/not-a-workspace",
    });
    assert.equal(globalThis.accountDialog.showWorkspaceSelector, true);
    await authenticate({ role: "super_admin" }, "customer");
    assert.equal(assigned, "/app/platform");
  } finally {
    await act(async () => {
      root.unmount();
    });
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.accountDialog;
    delete globalThis.accountProfile;
  }
});
