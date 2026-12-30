import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("Starter pricing dialog and full-page link resolve the same destination", async () => {
  const browser = new Window({ url: "http://localhost/pricing" });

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
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-starter-test-"));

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
        name: "starter-boundary-stubs",
        enforce: "pre",
        resolveId(id, importer) {
          if (id === "@event-management/ui") return "\0starter-ui";

          if (id.endsWith("/lib/auth/AuthProvider")) return "\0starter-auth";

          if (importer?.endsWith("/AuthDialog.tsx") && id === "./AuthForm")
            return "\0starter-form";
        },
        load(id) {
          if (id === "\0starter-ui")
            return `
              import React from "react";
              export function Icon() { return null; }
              export function NotificationProvider({ children }) { return children; }
              export function Dialog({ children }) {
                return React.createElement("div", { role: "dialog" }, children);
              }
              export function Button({ children }) {
                return React.createElement("button", null, children);
              }
            `;

          if (id === "\0starter-auth")
            return `
              import React, { createContext, useContext, useState } from "react";
              const Context = createContext(null);
              export function AuthProvider({ children }) {
                const [profile, setProfile] = useState(null);
                globalThis.setStarterProfile = setProfile;
                return React.createElement(Context.Provider, {
                  value: { profile, status: profile ? "signed-in" : "signed-out", clearError() {} },
                }, children);
              }
              export function useAuth() { return useContext(Context); }
            `;

          if (id === "\0starter-form")
            return `export function AuthForm() { return null; }`;
        },
      },
    ],
  });

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { StarterPlanLink } = await server.ssrLoadModule(
    "/src/components/public/site/StarterPlanLink.tsx",
  );
  const { loginContinuationClickScript } = await server.ssrLoadModule(
    "/src/lib/navigation/login-continuation.ts",
  );
  new Function("window", "document", "location", loginContinuationClickScript)(
    browser,
    browser.document,
    browser.location,
  );
  const marker = /clemora-login-continuation=%2Flogin%3Fstarter%3D1/;
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  let assigned;
  const originalWindow = globalThis.window;
  const cases = [
    [
      { role: "customer", organizerMemberships: [] },
      "/app/organizers?setup=1&plan=starter",
    ],
    [
      {
        role: "customer",
        organizerMemberships: [],
        organizerInquiryMemberships: [{ id: "inquiry", role: "customer" }],
      },
      "/app/organizers?setup=1&plan=starter",
    ],
    [
      {
        role: "customer",
        organizerMemberships: [{ id: "unfinished", setupRequired: true }],
      },
      "/app/organizers/unfinished/setup",
    ],
    [
      {
        role: "customer",
        organizerMemberships: [{ id: "ready", setupRequired: false }],
      },
      "/app/organizers/ready/billing",
    ],
    [
      {
        role: "customer",
        organizerMemberships: [
          { id: "first", setupRequired: false },
          { id: "second", setupRequired: true },
        ],
      },
      "/app/organizers/first/billing",
    ],
    [{ role: "super_admin", organizerMemberships: [] }, "/app/platform"],
  ];

  try {
    for (const [index, [profile, expected]] of cases.entries()) {
      assigned = undefined;
      await act(async () =>
        root.render(createElement(StarterPlanLink, { key: index })),
      );
      const link = container.querySelector("a");
      assert.equal(new URL(link.href).pathname, "/login");
      assert.equal(
        link.getAttribute("data-login-destination"),
        "/login?starter=1",
      );
      browser.document.cookie =
        "clemora-login-continuation=; Max-Age=0; Path=/; SameSite=Lax";
      const modifiedClick = new browser.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: true,
      });
      await act(async () => link.dispatchEvent(modifiedClick));
      assert.equal(modifiedClick.defaultPrevented, false);
      assert.ok(!container.querySelector('[role="dialog"]'));
      await act(async () =>
        link.dispatchEvent(
          new browser.MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        ),
      );
      assert.ok(container.querySelector('[role="dialog"]'));
      // The ctrl-click stored it; a handled dialog click must not add one.
      assert.match(browser.document.cookie, marker);
      browser.document.cookie =
        "clemora-login-continuation=; Max-Age=0; Path=/; SameSite=Lax";
      await act(async () =>
        link.dispatchEvent(
          new browser.MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        ),
      );
      assert.doesNotMatch(browser.document.cookie, marker);
      await act(async () =>
        link.dispatchEvent(
          new browser.MouseEvent("auxclick", {
            bubbles: true,
            cancelable: true,
            button: 1,
          }),
        ),
      );
      assert.match(browser.document.cookie, marker);
      globalThis.window = {
        location: {
          assign: (href) => {
            assigned = href;
          },
        },
        dispatchEvent: browser.dispatchEvent.bind(browser),
      };

      try {
        await act(async () => globalThis.setStarterProfile(profile));
      } finally {
        globalThis.window = originalWindow;
      }

      assert.equal(assigned, expected, `dialog destination for ${expected}`);
      await act(async () =>
        root.render(
          createElement(StarterPlanLink, { key: `signed-in-${index}` }),
        ),
      );
      await act(async () => globalThis.setStarterProfile(profile));

      if (profile.role === "super_admin") {
        assert.match(
          container.textContent,
          /Sign in as a customer to subscribe/,
        );
        assert.ok(!container.querySelector("a"));
      } else {
        const signedInLink = container.querySelector("a");
        assert.equal(signedInLink.getAttribute("href"), expected);
        assert.equal(signedInLink.getAttribute("data-login-destination"), null);
        const expectedLabel = profile.organizerMemberships?.[0]?.setupRequired
          ? "Finish organizer setup"
          : profile.organizerMemberships?.length
            ? "Open organizer billing"
            : "Choose Starter";
        assert.equal(signedInLink.textContent, expectedLabel);
      }
    }
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.setStarterProfile;
  }
});
