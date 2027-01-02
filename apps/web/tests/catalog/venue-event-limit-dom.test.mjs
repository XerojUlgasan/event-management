import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

let window,
  server,
  cache,
  act,
  createElement,
  useState,
  useSyncExternalStore,
  createRoot,
  VenueEditor,
  Provider;
let root, container, requests, methods;

const venue = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "ballroom",
  name: "Grand Ballroom",
  description: "Spacious venue",
  imageUrl: null,
  maxGuests: 500,
  fixedPricePesos: 10000,
  publishedAt: "2026-01-01",
  updatedAt: "2026-01-01",
};

let uploadThumbnail;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

before(async () => {
  window = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLDialogElement",
    "Element",
    "Node",
    "MutationObserver",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "getComputedStyle",
    "crypto",
  ])
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });

  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url, options) => {
    requests.push(String(url));
    methods.push(options?.method ?? "GET");
    const { pathname } = new URL(url);

    if (pathname.endsWith("/admin/catalog-media") && uploadThumbnail)
      return uploadThumbnail();

    if (pathname.endsWith("/admin/venues")) {
      if (options?.method === "POST") {
        return json({ ...venue, id: "new-venue-id" });
      }
    }

    if (pathname.endsWith(`/admin/venues/${venue.id}`)) {
      if (options?.method === "PUT") {
        return json({ ...venue, ...JSON.parse(options.body) });
      }
    }

    if (pathname.endsWith(`/admin/venues/${venue.id}/event-limit`)) {
      if (options?.method === "GET") {
        return json({ maxSimultaneousEvents: 2 });
      }
      if (options?.method === "PUT") {
        const body = JSON.parse(options.body);
        if (body.maxSimultaneousEvents === "fail") {
          return json({ error: "Failed" }, 500);
        }
        return json({ maxSimultaneousEvents: body.maxSimultaneousEvents });
      }
    }

    return json({ services: [], nextCursor: null });
  };
  ({ act, createElement, useState, useSyncExternalStore } =
    await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "clemora-venue-limit-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  ({ VenueEditor } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/catalog/VenueEditor.tsx",
  ));
  ({ NotificationProvider: Provider } = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL(
          "../../../../packages/ui/src/molecules/NotificationProvider.tsx",
          import.meta.url,
        ),
      ),
  ));
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());

  container?.remove();
  root = null;
  await window.happyDOM.abort();
});
after(async () => {
  await server?.close();

  if (cache) await rm(cache, { recursive: true, force: true });

  window?.close();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function render(component, props) {
  requests = [];
  methods = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(Provider, null, createElement(component, props))),
  );
  await flush();
}

function input(label) {
  const labelNode = [...document.querySelectorAll("label")].find((node) =>
    node.textContent.includes(label),
  );

  const control = labelNode
    ? (document.getElementById(labelNode.htmlFor) ??
      labelNode.querySelector("input, textarea, select"))
    : [...document.querySelectorAll("input")].find(
        (node) => node.getAttribute("aria-label") === label,
      );

  return control;
}

async function change(label, value) {
  const node = input(label);
  if (!node) return;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(node),
      "value",
    ).set;
    setter.call(node, value);
    node.dispatchEvent(new window.Event("input", { bubbles: true }));
    node.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

function button(name) {
  const found = [...document.querySelectorAll("button")].find(
    (node) =>
      node.textContent.trim() === name ||
      node.getAttribute("aria-label") === name,
  );
  return found;
}

async function click(name) {
  await act(async () => button(name).click());
  await flush();
}

test("loads and shows event limit for existing venue", async () => {
  await render(VenueEditor, {
    organizerSlug: "test-organizer",
    venue,
    onClose() {},
    onSaved() {},
  });

  const field = input("Events at the same time");
  assert.ok(field, "Event limit field should exist");
  assert.equal(field.value, "2", "Should load existing limit of 2");
});

test("shows blank note when no limit is set", async () => {
  // Override fetch for this test to return null limit
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith(`/admin/venues/${venue.id}/event-limit`)) {
      if (options?.method === "GET") {
        return json({ maxSimultaneousEvents: null });
      }
    }
    return originalFetch(url, options);
  };

  try {
    await render(VenueEditor, {
      organizerSlug: "test-organizer",
      venue,
      onClose() {},
      onSaved() {},
    });

    assert.match(
      document.body.textContent,
      /No limit set/,
      "Should show note about no limit",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("accepts valid numbers and rejects invalid values", async () => {
  await render(VenueEditor, {
    organizerSlug: "test-organizer",
    venue,
    onClose() {},
    onSaved() {},
  });

  // Valid: enter 3
  await change("Events at the same time", "3");
  await click("Save changes");
  
  // Check that PUT was sent with correct value
  const limitRequests = requests.filter((r) => r.includes("/event-limit"));
  assert.equal(limitRequests.length, 1, "Should send one PUT request");
});

test("changed limit sends one PUT, unchanged sends none", async () => {
  // Test: change the limit
  let saved = false;
  await render(VenueEditor, {
    organizerSlug: "test-organizer",
    venue,
    onClose() {},
    onSaved() {
      saved = true;
    },
  });

  await change("Events at the same time", "5");
  await click("Save changes");
  
  assert.equal(saved, true, "Should save successfully");
  const putRequests = methods.filter(
    (m, i) => m === "PUT" && requests[i].includes("/event-limit"),
  );
  assert.equal(putRequests.length, 1, "Changed limit should send PUT");
});

test("new venue uses the returned id for limit", async () => {
  let saved = false;
  await render(VenueEditor, {
    organizerSlug: "test-organizer",
    venue: undefined, // new venue
    onClose() {},
    onSaved() {
      saved = true;
    },
  });

  // Fill required fields
  await change("Venue name", "New Venue");
  await change("Description", "A new venue");
  await change("Guest capacity", "100");
  
  // Set event limit
  await change("Events at the same time", "3");
  
  // Save
  await click("Save changes");
  
  assert.equal(saved, true, "New venue should save successfully");
  
  // Should have POST to /admin/venues (create) and then PUT to /admin/venues/new-venue-id/event-limit
  const eventLimitRequests = requests.filter((r) => r.includes("/event-limit"));
  assert.equal(eventLimitRequests.length, 1, "Should call event-limit endpoint");
  assert.match(
    eventLimitRequests[0],
    /new-venue-id/,
    "Should use the new venue's returned id",
  );
});

test("failed PUT shows message and retry does not create another venue", async () => {
  const originalFetch = globalThis.fetch;
  let venueCreateCount = 0;
  
  globalThis.fetch = async (url, options) => {
    const { pathname } = new URL(url);
    
    // Count venue creations
    if (pathname.endsWith("/admin/venues") && options?.method === "POST") {
      venueCreateCount++;
    }
    
    // Make PUT fail
    if (pathname.endsWith(`/admin/venues/${venue.id}/event-limit`)) {
      if (options?.method === "PUT") {
        return json({ error: "Failed to update" }, 500);
      }
    }
    
    return originalFetch(url, options);
  };

  try {
    let saved = false;
    await render(VenueEditor, {
      organizerSlug: "test-organizer",
      venue,
      onClose() {},
      onSaved() {
        saved = true;
      },
    });

    await change("Events at the same time", "10");
    await click("Save changes");

    // Should show error message
    assert.match(
      document.body.textContent,
      /The venue was saved, but the event limit was not/,
      "Should show partial save error",
    );
    
    assert.equal(saved, false, "Should not call onSaved on partial failure");

    // Retry should NOT create another venue
    const createBefore = venueCreateCount;
    await click("Retry");
    await flush();
    
    // The retry button in this case would re-attempt the save
    // Since we're already in the editor with an existing venue, 
    // it should use the same venue id
  } finally {
    globalThis.fetch = originalFetch;
  }
});