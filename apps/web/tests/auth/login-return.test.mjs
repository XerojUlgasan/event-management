import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("targeted login composes the shared form with destination instructions", async () => {
  const messages = "/app/messages?conversation=private-id";
  const search = `?next=${encodeURIComponent(messages)}`;
  const browser = new Window({
    url: `http://localhost/login${search}#original`,
  });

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
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-login-test-"));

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
        name: "login-boundary-stubs",
        enforce: "pre",
        resolveId(id, importer) {
          if (id === "@event-management/ui") return "\0ui-test-entry";

          if (id.endsWith("/lib/auth/AuthProvider")) return "\0auth-stub";

          if (
            importer?.endsWith("/App.tsx") &&
            [
              "../workspaces/admin/AdminShell",
              "../workspaces/customer/CustomerDashboard",
              "../catalog/CatalogNavigationProvider",
            ].includes(id)
          )
            return "\0workspace-stub";
        },
        load(id) {
          if (id === "\0ui-test-entry")
            return `
          export { Button } from "../../../packages/ui/src/atoms/Button.tsx";
          export { Input } from "../../../packages/ui/src/atoms/Input.tsx";
          export { Icon } from "../../../packages/ui/src/atoms/Icon.tsx";
          export { GoogleMark } from "../../../packages/ui/src/atoms/GoogleMark.tsx";
          export { ActionLink } from "../../../packages/ui/src/atoms/ActionLink.tsx";
          export { Brand } from "../../../packages/ui/src/molecules/Brand.tsx";
          export { FormField } from "../../../packages/ui/src/molecules/FormField.tsx";
          export { InputGroup } from "../../../packages/ui/src/molecules/InputGroup.tsx";
          export { NotificationProvider, useNotifications } from "../../../packages/ui/src/molecules/NotificationProvider.tsx";
        `.replaceAll(
              "../../../packages/ui/",
              fileURLToPath(
                new URL("../../../../packages/ui/", import.meta.url),
              ),
            );

          if (id === "\0auth-stub")
            return `
              export const firebaseConfigured = false;
              export function AuthProvider({ children }) { return children; }
              export function useAuth() {
                const profile = globalThis.loginProfile ?? null;
                return { status: profile ? "signed-in" : "signed-out", profile, clearError() {} };
              }
            `;

          if (id === "\0workspace-stub")
            return `export function AdminShell() {} export function CustomerDashboard() {} export function CatalogNavigationProvider({children}) { return children; }`;
        },
      },
    ],
    ssr: { noExternal: ["@event-management/ui"] },
  });

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await server.ssrLoadModule(
    "/src/components/app/App.tsx",
  );
  const container = browser.document.createElement("div");
  let replacement;

  browser.location.replace = (href) => {
    replacement = href;
  };
  browser.document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () =>
      root.render(
        createElement(App, {
          initialPath: "/login",
          initialSearch: search,
          initialBrandName: "SALIKHA",
        }),
      ),
    );
    assert.match(
      container.textContent,
      /sign in to (?:continue to |open )?messages/i,
    );
    assert.doesNotMatch(container.textContent, /Open My Events|private-id/);
    assert.ok(container.querySelector('input[name="email"]'));
    await act(async () =>
      container
        .querySelector('a[href="#login-main"]')
        .dispatchEvent(
          new browser.MouseEvent("click", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(browser.document.activeElement?.id, "login-main");
    assert.equal(browser.location.hash, "#original");

    for (const [path, expected] of [
      ["/app/home", /continue to home/i],
      ["/app/organizers/private-id/settings", /organizer workspace/i],
      ["https://example.com/private-id", /requested page/i],
      ["/app/unknown/private-id", /requested page/i],
      ["/app/platform/cases", /platform workspace/i],
    ]) {
      const nextSearch = `?next=${encodeURIComponent(path)}`;
      await act(async () => {
        browser.history.replaceState(null, "", `/login${nextSearch}#original`);
        browser.dispatchEvent(new browser.Event("popstate"));
      });
      assert.match(container.textContent, expected);
      assert.doesNotMatch(
        container.textContent,
        /Open My Events|private-id|example\.com/,
      );
    }

    const register = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Create an account",
    );

    assert.ok(register);
    await act(async () => register.click());
    assert.ok(container.querySelector('input[name="name"]'));
    assert.match(
      container.textContent,
      /Use one account for your events and your business/i,
    );
    assert.doesNotMatch(
      container.textContent,
      /continue to the platform workspace/i,
    );

    const signIn = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Sign in",
    );

    assert.ok(signIn);
    await act(async () => signIn.click());
    assert.match(
      container.textContent,
      /sign in to continue to the platform workspace/i,
    );

    await act(async () => {
      globalThis.loginProfile = { role: "customer" };
      browser.history.replaceState(null, "", `/login${search}#original`);
      browser.dispatchEvent(new browser.Event("popstate"));
    });
    assert.equal(replacement, `${messages}#original`);

    const protectedPage = "/app/home/?filter=recent#bookings";

    await act(async () => {
      globalThis.loginProfile = null;
      browser.history.replaceState(null, "", protectedPage);
      browser.dispatchEvent(new browser.Event("popstate"));
    });
    assert.equal(
      replacement,
      `/login?next=${encodeURIComponent(protectedPage)}`,
    );
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.loginProfile;
  }
});
