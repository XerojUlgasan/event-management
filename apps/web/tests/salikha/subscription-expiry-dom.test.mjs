import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";

test("expiry notice offers renewal and explains continued work", async () => {
  const browser = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Node",
    "Event",
  ])
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });

  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });

  try {
    const { createElement, act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { SubscriptionExpiryNotice } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/settings/SubscriptionExpiryNotice.tsx",
    );
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    await act(() =>
      root.render(
        createElement(SubscriptionExpiryNotice, {
          billingHref: "/app/organizers/id/billing",
        }),
      ),
    );
    assert.match(node.textContent, /Subscription expired/);
    assert.match(node.textContent, /messages, quotations, schedule/);
    assert.equal(
      node.querySelector("a")?.getAttribute("href"),
      "/app/organizers/id/billing",
    );
    await act(() => root.unmount());
  } finally {
    await server.close();
    browser.happyDOM.abort();
  }
});
