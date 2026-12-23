import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("OrganizerSetupAuth opens AuthDialog in place, handles close/reopen, and continues to validated setup URL", async () => {
  const browser = new Window({ url: "http://localhost/organizers/start" });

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
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-setup-auth-test-"));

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
        name: "setup-auth-stubs",
        enforce: "pre",
        resolveId(id, importer) {
          if (id === "@event-management/ui") return "\0setup-ui";

          if (id.endsWith("/lib/auth/AuthProvider")) return "\0setup-auth";

          if (importer?.endsWith("/AuthDialog.tsx") && id === "./AuthForm")
            return "\0setup-form";
        },
        load(id) {
          if (id === "\0setup-ui")
            return `
              import React from "react";
              export function NotificationProvider({ children }) { return children; }
              export function PageHeader({ title, description }) {
                return React.createElement("div", null,
                  React.createElement("h1", null, title),
                  description && React.createElement("p", null, description),
                );
              }
              export function Panel({ children, ...props }) {
                return React.createElement("section", props, children);
              }
              export function Icon() { return null; }
              export function ActionLink({ href, children }) {
                return React.createElement("a", { href }, children);
              }
              export const Button = React.forwardRef(function Button({ children, onClick, ...props }, ref) {
                return React.createElement("button", { ref, type: "button", onClick, ...props }, children);
              });
              export function Dialog({ children, title, intro, onClose }) {
                return React.createElement("div", { role: "dialog", "aria-label": title },
                  React.createElement("p", null, intro),
                  React.createElement("button", { type: "button", "data-close": "1", onClick: onClose }, "Close"),
                  children,
                );
              }
            `;

          if (id === "\0setup-auth")
            return `
              import React, { createContext, useContext, useState } from "react";
              const Context = createContext(null);
              export function AuthProvider({ children }) {
                const [profile, setProfile] = useState(null);
                globalThis.setSetupProfile = setProfile;
                return React.createElement(Context.Provider, {
                  value: { profile, status: profile ? "signed-in" : "signed-out", clearError() {} },
                }, children);
              }
              export function useAuth() { return useContext(Context); }
            `;

          if (id === "\0setup-form")
            return `export function AuthForm() { return null; }`;
        },
      },
    ],
  });

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { OrganizerSetupAuth } = await server.ssrLoadModule(
    "/src/components/auth/OrganizerSetupAuth.tsx",
  );
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  const originalWindow = globalThis.window;

  const cases = [
    {
      name: "default customer setup",
      setup: {},
      profile: { role: "customer", organizerMemberships: [] },
      expected: "/app/organizers?setup=1",
    },
    {
      name: "preferred plan and payment return",
      setup: {
        organizerId: "org-123",
        preferredPlan: "starter",
        returningFromPayment: true,
      },
      profile: { role: "customer", organizerMemberships: [] },
      expected:
        "/app/organizers?setup=1&organizerId=org-123&plan=starter&return=payment",
    },
    {
      name: "admin continues to setup",
      setup: { preferredPlan: "starter" },
      profile: { role: "admin", organizerMemberships: [] },
      expected: "/app/organizers?setup=1&plan=starter",
    },
    {
      name: "super_admin falls back to platform home",
      setup: { preferredPlan: "starter" },
      profile: { role: "super_admin", organizerMemberships: [] },
      expected: "/app/platform",
    },
  ];

  try {
    for (const [index, item] of cases.entries()) {
      let replaced;
      await act(async () =>
        root.render(
          createElement(OrganizerSetupAuth, {
            key: index,
            setup: item.setup,
          }),
        ),
      );

      // Dialog opens immediately in place.
      const dialog = container.querySelector('[role="dialog"]');
      assert.ok(dialog, `${item.name}: dialog should open on mount`);

      // Closing keeps the user on the page and lets them reopen the dialog.
      await act(async () =>
        dialog.querySelector('[data-close="1"]').dispatchEvent(
          new browser.MouseEvent("click", {
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      assert.equal(
        container.querySelector('[role="dialog"]'),
        null,
        `${item.name}: dialog should close`,
      );
      const reopen = container.querySelector("button");
      assert.ok(reopen, `${item.name}: reopen button should remain visible`);
      assert.equal(reopen.textContent, "Sign in to continue");
      assert.equal(
        container.querySelector("a")?.getAttribute("href"),
        "/for-organizers",
      );

      await act(async () =>
        reopen.dispatchEvent(
          new browser.MouseEvent("click", { bubbles: true, cancelable: true }),
        ),
      );
      assert.ok(
        container.querySelector('[role="dialog"]'),
        `${item.name}: dialog should reopen`,
      );

      globalThis.window = {
        location: {
          replace: (href) => {
            replaced = href;
          },
        },
        dispatchEvent: browser.dispatchEvent.bind(browser),
      };

      try {
        await act(async () => globalThis.setSetupProfile(item.profile));
      } finally {
        globalThis.window = originalWindow;
      }

      assert.equal(replaced, item.expected, item.name);
    }
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.setSetupProfile;
  }
});
