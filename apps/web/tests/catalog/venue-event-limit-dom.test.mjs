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
let root, container, requests, api;
const mediaId = "33333333-3333-4333-8333-333333333333";
const newId = "44444444-4444-4444-8444-444444444444";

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
    "File",
    "FormData",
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
    const { pathname } = new URL(url);
    const method = options?.method ?? "GET";
    const body =
      typeof options?.body === "string" ? JSON.parse(options.body) : undefined;
    requests.push({ method, pathname, body });

    if (pathname.endsWith("/admin/catalog-media"))
      return json({
        id: mediaId,
        kind: "image",
        source: "upload",
        url: `/v1/catalog-media/${mediaId}`,
      });

    if (pathname.endsWith("/event-limit")) {
      if (method === "GET")
        return api.loadFails
          ? json({ error: "Down" }, 500)
          : json({ maxSimultaneousEvents: api.limit });

      return api.saveFails ? json({ error: "Down" }, 500) : json(body);
    }

    if (pathname.endsWith("/admin/venues"))
      return json({ ...venue, id: newId, updatedAt: "2026-02-01" });

    return json({
      ...venue,
      id: pathname.split("/").at(-1),
      updatedAt: "2026-03-01",
    });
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

const label = "Events at the same time";

const calls = (method, ending) =>
  requests.filter(
    (request) => request.method === method && request.pathname.endsWith(ending),
  );

async function open(props = {}, settings = {}) {
  api = { limit: 2, loadFails: false, saveFails: false, ...settings };
  const events = { saved: 0, closed: 0 };

  await render(VenueEditor, {
    organizerSlug: "test-organizer",
    venue,
    onClose: () => events.closed++,
    onSaved: () => events.saved++,
    ...props,
  });

  return events;
}

test("shows the saved limit and sends nothing for it when unchanged", async () => {
  const events = await open();
  assert.equal(input(label).value, "2");

  await change("Venue name", "Renamed Ballroom");
  await click("Save changes");

  assert.equal(events.saved, 1);
  assert.equal(calls("PUT", "/event-limit").length, 0);
});

test("saves a changed limit, and a cleared one as no limit", async () => {
  await open();
  await change(label, "5");
  await click("Save changes");
  assert.deepEqual(calls("PUT", "/event-limit")[0].body, {
    maxSimultaneousEvents: 5,
  });

  await act(async () => root.unmount());
  await open();
  await change(label, "");
  assert.match(document.body.textContent, /No limit set/);
  await click("Save changes");
  assert.deepEqual(calls("PUT", "/event-limit")[0].body, {
    maxSimultaneousEvents: null,
  });
});

test("blocks zero and fractions", async () => {
  await open();

  for (const value of ["0", "1.5"]) {
    await change(label, value);
    await click("Save changes");
    assert.match(document.body.textContent, /whole number, 1 or more/);
  }

  assert.equal(
    requests.filter((request) => request.method === "PUT").length,
    0,
  );
});

test("keeps the field off when the limit cannot load, then retries", async () => {
  await open({}, { loadFails: true });
  assert.equal(input(label).disabled, true);
  assert.match(document.body.textContent, /Could not load the event limit/);
  assert.doesNotMatch(document.body.textContent, /No limit set/);

  api.loadFails = false;
  await click("Retry");
  assert.equal(input(label).disabled, false);
  assert.equal(input(label).value, "2");
});

test("a retry after a failed limit updates the venue just created", async () => {
  const events = await open({ venue: undefined }, { saveFails: true });
  await change("Venue name", "New Venue");
  await change("Guest capacity", "100");
  await change("Description", "A quiet hall.");
  await change(label, "3");

  const picker = document.querySelector('input[type="file"]');
  Object.defineProperty(picker, "files", {
    value: [new window.File(["x"], "a.png", { type: "image/png" })],
    configurable: true,
  });
  await act(async () => {
    picker.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await flush();

  await click("Save changes");
  assert.match(
    document.body.textContent,
    /The venue was saved, but the event limit was not/,
  );
  assert.equal(events.saved, 0);

  api.saveFails = false;
  await click("Save changes");

  assert.equal(events.saved, 1);
  assert.equal(calls("POST", "/admin/venues").length, 1);
  assert.equal(calls("PUT", `/admin/venues/${newId}`).length, 1);
  assert.deepEqual(
    calls("PUT", `/${newId}/event-limit`).map((request) => request.body),
    [{ maxSimultaneousEvents: 3 }, { maxSimultaneousEvents: 3 }],
  );
  assert.equal(calls("DELETE", mediaId).length, 0);
});
