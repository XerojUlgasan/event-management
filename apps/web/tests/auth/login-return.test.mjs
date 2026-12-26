import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

async function createLoginHarness() {
  const browser = new Window({ url: "http://localhost/login#original" });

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

          if (id.endsWith("/messages/guest")) return "\0guest-claim-stub";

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
          export function Tabs() { return null; }
          export { NotificationProvider, useNotifications } from "../../../packages/ui/src/molecules/NotificationProvider.tsx";
        `.replaceAll(
              "../../../packages/ui/",
              fileURLToPath(
                new URL("../../../../packages/ui/", import.meta.url),
              ),
            );

          if (id === "\0auth-stub")
            return `
              import { useEffect, useState } from "react";
              export const firebaseConfigured = false;
              export function AuthProvider({ children }) { return children; }
              export function useAuth() {
                const [, setRevision] = useState(0);
                useEffect(() => {
                  const rerender = () => setRevision((revision) => revision + 1);
                  window.addEventListener("test:auth", rerender);
                  return () => window.removeEventListener("test:auth", rerender);
                }, []);
                const profile = globalThis.loginProfile ?? null;
                return { status: profile ? "signed-in" : "signed-out", profile, clearError() {}, signOut: () => globalThis.loginSignOut() };
              }
            `;

          if (id === "\0guest-claim-stub")
            return `export const claimGuestChat = (id) => globalThis.loginClaimGuest(id);`;

          if (id === "\0workspace-stub")
            return `
              import { createElement } from "react";
              export function AdminShell() {}
              export function CustomerDashboard({ onSignOut }) {
                return createElement("button", { id: "sign-out", onClick: onSignOut }, "Sign out");
              }
              export function CatalogNavigationProvider({ children }) { return children; }
            `;
        },
      },
    ],
    ssr: { noExternal: ["@event-management/ui"] },
  });

  return { browser, server, cacheDir };
}

test("clean login ignores URL context and resumes only a trusted continuation", async () => {
  const messages = "/app/messages?conversation=private-id";
  const { browser, server, cacheDir } = await createLoginHarness();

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
          initialSearch: "",
          initialBrandName: "SALIKHA",
          initialLoginContinuation: messages,
        }),
      ),
    );
    assert.match(container.textContent, /Sign in to continue to Messages\./i);
    assert.doesNotMatch(container.textContent, /private-id|requested page/i);
    assert.equal(browser.location.search, "");
    assert.equal(browser.location.hash, "");
    assert.ok(container.querySelector('input[name="email"]'));
    await act(async () =>
      container
        .querySelector('a[href="#login-main"]')
        .dispatchEvent(
          new browser.MouseEvent("click", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(browser.document.activeElement?.id, "login-main");
    assert.equal(browser.location.hash, "");

    for (const path of [
      "/app/home",
      "/app/organizers/private-id/settings",
      "https://example.com/private-id",
      "/app/unknown/private-id",
      "/app/platform/cases",
    ]) {
      const nextSearch = `?next=${encodeURIComponent(path)}`;
      await act(async () => {
        browser.history.replaceState(null, "", `/login${nextSearch}#original`);
        browser.dispatchEvent(new browser.Event("popstate"));
      });
      assert.match(container.textContent, /Sign in to continue to Messages\./i);
      assert.doesNotMatch(container.textContent, /private-id|example\.com/);
      assert.equal(browser.location.search, "");
      assert.equal(browser.location.hash, "");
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
    assert.match(container.textContent, /Sign in to continue to Messages\./i);

    await act(async () => {
      globalThis.loginProfile = { role: "customer" };
      browser.history.replaceState(null, "", "/login#original");
      browser.dispatchEvent(new browser.Event("popstate"));
    });
    assert.equal(replacement, `${messages}#original`);

    const protectedPage = "/app/home/?filter=recent#bookings";

    await act(async () => {
      globalThis.loginProfile = null;
      browser.history.replaceState(null, "", protectedPage);
      browser.dispatchEvent(new browser.Event("popstate"));
    });
    assert.equal(replacement, "/login");
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.loginProfile;
  }
});

test("signing out does not remember the page, but an expired session does", async () => {
  const { browser, server, cacheDir } = await createLoginHarness();

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await server.ssrLoadModule(
    "/src/components/app/App.tsx",
  );
  const container = browser.document.createElement("div");
  const customer = {
    id: "customer",
    role: "customer",
    email: "customer@example.test",
    organizerMemberships: [],
  };
  const remembered = /clemora-login-continuation=%2Fapp%2Fevents/;

  const setProfile = (profile) => {
    globalThis.loginProfile = profile;
    browser.dispatchEvent(new browser.Event("test:auth"));
  };

  let replacement;
  let assigned;

  browser.location.replace = (href) => {
    replacement = href;
  };
  browser.location.assign = (href) => {
    assigned = href;
  };
  browser.history.replaceState(null, "", "/app/events");
  browser.document.body.append(container);
  globalThis.loginProfile = customer;
  const root = createRoot(container);

  const signOut = () =>
    act(async () => container.querySelector("#sign-out").click());

  try {
    await act(async () =>
      root.render(
        createElement(App, {
          initialPath: "/app/events",
          initialSearch: "",
          initialBrandName: "SALIKHA",
        }),
      ),
    );

    // A failed sign-out keeps the account, so a later expiry still remembers.
    globalThis.loginSignOut = async () => {
      throw new Error("offline");
    };
    await signOut();
    assert.ok(container.querySelector("#sign-out"));
    await act(async () => setProfile(null));
    assert.equal(replacement, "/login");
    assert.match(browser.document.cookie, remembered);

    browser.document.cookie =
      "clemora-login-continuation=; Max-Age=0; Path=/; SameSite=Lax";
    await act(async () => setProfile(customer));

    // The status changes before sign-out resolves, as in AuthProvider.
    replacement = undefined;
    globalThis.loginSignOut = async () => {
      setProfile(null);
      await Promise.resolve();
    };
    await signOut();
    assert.equal(replacement, "/login");
    assert.equal(assigned, "/login");
    assert.doesNotMatch(browser.document.cookie, /clemora-login-continuation=/);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.loginProfile;
    delete globalThis.loginSignOut;
  }
});

test("organizer entry sign-in link keeps the login href and stores the destination", async () => {
  const { browser, server, cacheDir } = await createLoginHarness();

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LoginContinuationLink } = await server.ssrLoadModule(
    "/src/components/auth/LoginContinuationLink.tsx",
  );
  const container = browser.document.createElement("div");
  const root = createRoot(container);

  try {
    await act(async () =>
      root.render(
        createElement(LoginContinuationLink, {
          intent: { action: "open" },
          label: "Open my workspace",
        }),
      ),
    );
    const anchor = container.querySelector("a");
    const wrapper = container.querySelector(
      '[data-login-destination="/app/organizers"]',
    );

    assert.ok(wrapper);
    assert.equal(anchor.getAttribute("href"), "/login");
    assert.match(anchor.textContent ?? "", /Open my workspace/);

    const { renderToStaticMarkup } = await import("react-dom/server");
    const staticMarkup = renderToStaticMarkup(
      createElement(LoginContinuationLink, {
        intent: { action: "open" },
        label: "Open my workspace",
      }),
    );

    assert.match(staticMarkup, /data-login-destination="\/app\/organizers"/);
    assert.match(staticMarkup, /href="\/login"/);

    await act(async () => {
      anchor.dispatchEvent(
        new browser.MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    assert.match(
      browser.document.cookie,
      /clemora-login-continuation=%2Fapp%2Forganizers/,
    );
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});

async function withGuestLogin(run) {
  const { browser, server, cacheDir } = await createLoginHarness();
  const { act, createElement, StrictMode } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await server.ssrLoadModule(
    "/src/components/app/App.tsx",
  );
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  browser.history.replaceState(null, "", "/login");
  const claims = [];
  const replacements = [];
  const assigned = [];
  const customer = {
    id: "customer",
    role: "customer",
    organizerMemberships: [],
  };
  const marker = "/login?guest=guest%2Fchat";
  const destination =
    "/app/messages?conversation=customer-chat&storefront=party";

  const stored = () =>
    browser.sessionStorage.getItem("clemora-login-continuation");

  const button = (label) =>
    [...container.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );

  let root;

  let claim = async () => ({
    conversationId: "customer-chat",
    organizerSlug: "party",
  });

  browser.location.replace = (href) => replacements.push(href);
  browser.location.assign = (href) => assigned.push(href);
  globalThis.loginClaimGuest = (id) => {
    claims.push(id);

    return claim();
  };

  const setProfile = (profile) => {
    globalThis.loginProfile = profile;
    browser.dispatchEvent(new browser.Event("test:auth"));
  };

  try {
    await run({
      browser,
      container,
      claims,
      replacements,
      assigned,
      marker,
      destination,
      customer,
      stored,
      button,
      act,
      setProfile: (profile) => act(async () => setProfile(profile)),
      setClaim: (next) => {
        claim = next;
      },
      setSignOut: (next) => {
        globalThis.loginSignOut = async () => {
          await next();
          setProfile(null);
        };
      },
      render: async (initialLoginContinuation, initialSearch = "") => {
        if (root) await act(async () => root.unmount());

        root = createRoot(container);
        await act(async () =>
          root.render(
            createElement(
              StrictMode,
              null,
              createElement(App, {
                initialPath: "/login",
                initialSearch,
                initialBrandName: "SALIKHA",
                initialLoginContinuation,
              }),
            ),
          ),
        );
      },
    });
  } finally {
    if (root) await act(async () => root.unmount());

    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.loginProfile;
    delete globalThis.loginClaimGuest;
    delete globalThis.loginSignOut;
  }
}

test("saved guest login claims once and replaces login with the storefront conversation", () =>
  withGuestLogin(
    async ({
      render,
      marker,
      container,
      customer,
      setProfile,
      claims,
      replacements,
      destination,
      stored,
    }) => {
      await render(marker);
      assert.match(
        container.textContent,
        /Sign in to continue to your conversation\./,
      );
      assert.doesNotMatch(container.textContent, /guest\/chat/);
      assert.equal(stored(), marker);

      await setProfile(customer);

      assert.deepEqual(claims, ["guest/chat"]);
      assert.deepEqual(replacements, [destination]);
      assert.equal(stored(), null);
    },
  ));

test("failed guest claim stays retryable across profile refresh and reload", (t) =>
  withGuestLogin(
    async ({
      render,
      marker,
      container,
      customer,
      setProfile,
      setClaim,
      claims,
      replacements,
      destination,
      stored,
      button,
      act,
    }) => {
      await setProfile(customer);
      setClaim(async () => {
        throw new Error("offline");
      });
      await render(marker);
      await setProfile({ ...customer });

      assert.deepEqual(claims, ["guest/chat"]);
      assert.deepEqual(replacements, []);
      assert.match(container.textContent, /could not attach this conversation/);
      assert.equal(stored(), marker);

      t.mock.method(performance, "getEntriesByType", () => [
        { type: "reload" },
      ]);
      await render(undefined);
      assert.deepEqual(claims, ["guest/chat"]);

      let finish;
      setClaim(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const retry = button("Retry");
      assert.ok(retry);
      await act(async () => {
        retry.click();
        retry.click();
      });
      assert.deepEqual(claims, ["guest/chat", "guest/chat"]);
      await act(async () =>
        finish({ conversationId: "customer-chat", organizerSlug: "party" }),
      );
      assert.deepEqual(replacements, [destination]);
      assert.equal(stored(), null);
    },
  ));

test("ineligible guest continuation supports account switching and keeps the saved chat", () =>
  withGuestLogin(
    async ({
      render,
      marker,
      container,
      customer,
      setProfile,
      setSignOut,
      claims,
      replacements,
      assigned,
      destination,
      stored,
      button,
      act,
      browser,
    }) => {
      await setProfile({
        id: "admin",
        role: "admin",
        organizerMemberships: [],
      });
      await render(marker);
      assert.deepEqual(claims, []);
      assert.match(container.textContent, /continued with a customer account/);
      assert.ok(!button("Retry"));

      setSignOut(async () => {
        throw new Error("offline");
      });
      await act(async () => button("Sign in with another account").click());
      assert.match(container.textContent, /Unable to sign out/);
      assert.ok(button("Continue to workspace"));

      setSignOut(async () => {});
      await act(async () => button("Sign in with another account").click());
      assert.ok(container.querySelector('input[name="email"]'));
      assert.equal(browser.location.pathname, "/login");
      assert.deepEqual(replacements, []);
      assert.deepEqual(assigned, []);
      assert.equal(stored(), marker);

      await setProfile(customer);
      assert.deepEqual(claims, ["guest/chat"]);
      assert.deepEqual(replacements, [destination]);
    },
  ));

test("continuing to the workspace discards the saved guest continuation", () =>
  withGuestLogin(
    async ({
      render,
      marker,
      customer,
      setProfile,
      setClaim,
      stored,
      button,
      act,
      replacements,
    }) => {
      await setProfile(customer);
      setClaim(async () => {
        throw new Error("offline");
      });
      await render(marker);
      await act(async () => button("Continue to workspace").click());

      assert.deepEqual(replacements, ["/app/home"]);
      assert.equal(stored(), null);
    },
  ));

test("a guest query in the address bar never starts a claim", () =>
  withGuestLogin(
    async ({ browser, render, customer, setProfile, claims, replacements }) => {
      browser.history.replaceState(null, "", "/login?guest=private-id");
      await setProfile(customer);
      await render(undefined, "?guest=private-id");

      assert.equal(browser.location.search, "");
      assert.deepEqual(claims, []);
      assert.deepEqual(replacements.at(-1), "/app/events");
    },
  ));
