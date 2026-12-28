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
  PackageEditor,
  ServiceEditor,
  VenueEditor,
  CustomerCatalogPage,
  PublicCatalog,
  Provider;
let root, container, requests, methods;
let uploadThumbnail;

const service = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "photo",
  name: "Photography",
  description: "Coverage",
  imageUrl: null,
  pricingMode: "base_excess",
  basePriceMinor: 500000,
  includedMinutes: 240,
  extraHourRateMinor: 90000,
};

const second = {
  ...service,
  id: "66666666-6666-4666-8666-666666666666",
  name: "Music",
  slug: "music",
};

const packageItem = {
  id: "33333333-3333-4333-8333-333333333333",
  slug: "package",
  name: "Celebration",
  description: "",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 1000000 },
  imageUrl: null,
  updatedAt: "2026-01-01",
  packageType: "custom",
  eventType: "Wedding",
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

    if (pathname.endsWith(`/admin/services/${service.id}`))
      return json(service);

    if (pathname.endsWith(`/packages/${packageItem.id}`))
      return json(packageItem);

    if (pathname.endsWith("/packages"))
      return json({ packages: [packageItem], nextCursor: null });

    const publicService = { ...service, imageUrl: "/photos/photo.jpg" };

    if (pathname.endsWith(`/services/${service.id}`))
      return json(publicService);

    if (pathname.endsWith("/services") && !pathname.endsWith("/admin/services"))
      return json({ services: [publicService], nextCursor: null });

    return json({ services: [service, second], nextCursor: null });
  };
  ({ act, createElement, useState, useSyncExternalStore } =
    await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "clemora-package-dom-"));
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
  ({ PackageEditor } = await server.ssrLoadModule(
    "/src/components/catalog/PackageEditor.tsx",
  ));
  ({ ServiceEditor } = await server.ssrLoadModule(
    "/src/components/catalog/ServiceEditor.tsx",
  ));
  ({ VenueEditor } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/catalog/VenueEditor.tsx",
  ));
  ({ CustomerCatalogPage } = await server.ssrLoadModule(
    "/src/components/workspaces/customer/catalog/CustomerCatalogPage.tsx",
  ));
  ({ PublicCatalog } = await server.ssrLoadModule(
    "/src/components/catalog/PublicCatalog.tsx",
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
  uploadThumbnail = undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(Provider, null, createElement(component, props))),
  );
  await flush();
}

function button(name) {
  const found = [...document.querySelectorAll("button")].find(
    (node) =>
      node.textContent.trim() === name ||
      (["Private package details", "Package details"].includes(name) &&
        node.textContent.includes(name)) ||
      node.getAttribute("aria-label") === name,
  );

  assert.ok(
    found,
    `Missing button ${name}: ${document.body.textContent.slice(-1000)}`,
  );

  return found;
}

async function click(name) {
  await act(async () => button(name).click());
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

  assert.ok(control, `Missing label ${label}`);

  return control;
}

async function change(label, value) {
  const node = input(label);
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

async function apiError(packages) {
  const { ApiError } = await server.ssrLoadModule("/src/lib/http/request.ts");

  return new ApiError(
    "Confirm",
    409,
    "PACKAGES_AFFECTED",
    undefined,
    undefined,
    packages,
  );
}

test("confirmation cancellation preserves the service draft", async () => {
  let calls = 0,
    saved = false;
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {
      saved = true;
    },
    onSave: async () => {
      calls++;
      throw await apiError([{ id: "1", name: "Wedding" }]);
    },
  });
  await change("Service name", "Updated photography");
  const image = {
    id: crypto.randomUUID(),
    kind: "image",
    source: "upload",
    url: "/v1/catalog-media/" + crypto.randomUUID(),
  };
  uploadThumbnail = () => json(image);
  const picker = document.querySelector('input[aria-label="Choose photos"]');
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [new File(["photo"], "card.png", { type: "image/png" })],
  });
  await act(async () =>
    picker.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await flush();
  await click("Save changes");
  assert.match(document.body.textContent, /Wedding/);
  await act(async () =>
    [...document.querySelectorAll("dialog")]
      .at(-1)
      .querySelectorAll("button")[1]
      .click(),
  );
  await flush();
  assert.equal(calls, 1);
  assert.equal(saved, false);
  assert.equal(input("Service name").value, "Updated photography");
  assert.ok(document.querySelector(`img[src*="${image.url}"]`));
  assert.equal(methods.filter((method) => method === "DELETE").length, 0);
  assert.match(
    document.body.textContent,
    /Not saved. Your changes are still here/,
  );
});

test("confirmation sends displayed ids and handles a changed list", async () => {
  const calls = [];
  let saved = false;
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {
      saved = true;
    },
    onSave: async (...args) => {
      calls.push(args);

      if (calls.length === 1)
        throw await apiError([{ id: "1", name: "Wedding" }]);

      if (calls.length === 2)
        throw await apiError([{ id: "2", name: "Birthday" }]);
    },
  });
  await click("Save changes");
  await click("Save service");
  assert.deepEqual(calls[1][2], ["1"]);
  assert.match(document.body.textContent, /package list changed/);
  await click("Save service");
  assert.deepEqual(calls[2][2], ["2"]);
  assert.equal(saved, true);
});

test("unaffected service saves without an alert", async () => {
  let saved = false;
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {
      saved = true;
    },
    onSave: async () => {},
  });
  await click("Save changes");
  assert.equal(saved, true);
  assert.doesNotMatch(document.body.textContent, /Packages use this service/);
});

test("other conflict displays the refresh message", async () => {
  const { ApiError } = await server.ssrLoadModule("/src/lib/http/request.ts");
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {},
    onSave: async () => {
      throw new ApiError("Service changed. Refresh and try again", 409);
    },
  });
  await click("Save changes");
  assert.match(
    document.body.textContent,
    /Service changed. Refresh and try again/,
  );
});

test("both update clients send confirmed package ids", async () => {
  const { updateService } = await server.ssrLoadModule(
    "/src/lib/data/catalog/services.ts",
  );
  const { updateAdminOrganizerService } = await server.ssrLoadModule(
    "/src/lib/data/catalog/organizer-catalog.ts",
  );
  const original = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push({
      url: String(url),
      method: options.method,
      body: JSON.parse(options.body),
    });

    return json(service);
  };

  try {
    await updateService(service.id, service, "date", null, ["package-id"]);
    await updateAdminOrganizerService(
      "organizer",
      service.id,
      service,
      "date",
      null,
      ["package-id"],
    );
    assert.deepEqual(
      sent.map(({ method, body }) => [method, body.confirmedPackageIds]),
      [
        ["PATCH", ["package-id"]],
        ["PUT", ["package-id"]],
      ],
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("confirmation ignores a second click while saving", async () => {
  let calls = 0,
    release;
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {},
    onSave: async () => {
      calls++;

      if (calls === 1) throw await apiError([{ id: "1", name: "Wedding" }]);

      await new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  await click("Save changes");
  await act(async () => {
    button("Save service").click();
    button("Save service").click();
  });
  assert.equal(calls, 2);
  await act(async () => release());
});

test("Escape cancels confirmation and keeps the editor usable", async () => {
  await render(ServiceEditor, {
    initial: service,
    onClose() {},
    onSaved() {},
    onSave: async () => {
      throw await apiError([{ id: "1", name: "Wedding" }]);
    },
  });
  await click("Save changes");
  await act(async () =>
    [...document.querySelectorAll("dialog")]
      .at(-1)
      .dispatchEvent(new window.Event("cancel", { cancelable: true })),
  );
  await flush();
  assert.match(
    document.body.textContent,
    /Not saved. Your changes are still here/,
  );
  assert.doesNotMatch(document.body.textContent, /Packages use this service/);
});

test("unmount settles a pending confirmation without an unhandled rejection", async () => {
  const errors = [];

  const handle = (error) => errors.push(error);

  process.on("unhandledRejection", handle);

  try {
    await render(ServiceEditor, {
      initial: service,
      onClose() {},
      onSaved() {},
      onSave: async () => {
        throw await apiError([{ id: "1", name: "Wedding" }]);
      },
    });
    await click("Save changes");
    await act(async () => root.unmount());
    root = null;
    await flush();
    assert.equal(errors.length, 0);
  } finally {
    process.off("unhandledRejection", handle);
  }
});
