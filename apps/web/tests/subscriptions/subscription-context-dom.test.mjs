import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const id = "11111111-0000-4000-8000-000000000000";

const base = {
  id,
  name: "Test",
  slug: "test",
  role: "owner",
  isPublic: true,
  setupRequired: false,
  status: "none",
  expiresAt: null,
  graceEndsAt: null,
};

test("subscription notices and refresh preserve the mounted form", async () => {
  const browser = new Window({ url: "http://localhost/" });
  const cache = await mkdtemp(join(tmpdir(), "subscription-dom-"));
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: cache,
    configFile: false,
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    ssr: {
      noExternal: [
        "@event-management/ui",
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
      ],
    },
    logLevel: "silent",
  });
  const oldFetch = globalThis.fetch;
  let unmount;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "Element",
      "Node",
      "Event",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    let current = base;
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;

      return Response.json({
        organizerMemberships: current.role === "customer" ? [] : [current],
        organizerInquiryMemberships:
          current.role === "customer" ? [current] : [],
      });
    };
    const { act, createElement: h } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { SubscriptionProvider, SubscriptionNotice, useSubscription } =
      await server.ssrLoadModule(
        "/src/components/workspaces/organizer/subscription/SubscriptionContext.tsx",
      );
    function Child() {
      const value = useSubscription();

      return h(
        "div",
        null,
        h(SubscriptionNotice, { organizerId: id }),
        h(
          "output",
          null,
          `${value.status}:${value.canManage}:${value.canMessage}:${value.canRenew}`,
        ),
        h("input", { defaultValue: "draft" }),
      );
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());
    await act(async () =>
      root.render(
        h(SubscriptionProvider, { organizerId: id, initial: base }, h(Child)),
      ),
    );
    assert.match(container.textContent, /Subscribe to open your storefront/);
    assert.match(container.textContent, /none:false:false:true/);
    const field = container.querySelector("input");
    field.value = "unsaved";

    for (const [status, expected] of [
      ["active", "active:true:true:true"],
      ["grace", "grace:false:true:true"],
      ["expired", "expired:false:false:true"],
    ]) {
      current = { ...base, status };
      await act(async () => window.dispatchEvent(new Event("focus")));
      assert.match(container.textContent, new RegExp(expected));
      assert.equal(field.value, "unsaved");
    }

    current = { ...base, role: "customer", status: "grace" };
    await act(async () =>
      window.dispatchEvent(new Event("clemora:subscription-inactive")),
    );
    assert.match(container.textContent, /Ask an owner or admin to renew/);
    assert.equal(container.querySelector("a"), null);
    assert.equal(field.value, "unsaved");
    current = { ...base, setupRequired: true };
    await act(async () => window.dispatchEvent(new Event("focus")));
    assert.equal(container.querySelector('[role="status"]'), null);
    assert.ok(requests >= 5);
  } finally {
    await unmount?.();
    globalThis.fetch = oldFetch;
    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
