import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const organizerSlug = "catalog-test";
const publishedAt = "2026-12-01T00:00:00.000Z";

const venue = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "garden-hall",
  name: "Garden Hall",
  collection: "venues",
  description: "Indoor and garden spaces.",
  imageUrl: "/v1/catalog-media/fixture-photo",
  publishedAt: null,
  archivedAt: null,
  pricePesos: null,
  hourlyRatePesos: null,
  includedHours: null,
  location: "Davao City",
  maxGuests: 120,
};

const packageListing = {
  ...venue,
  id: "22222222-2222-4222-8222-222222222222",
  slug: "reception-package",
  name: "Reception Package",
  collection: "packages",
  publishedAt,
  pricePesos: 12000,
  location: null,
  maxGuests: null,
};

const sections = [
  { id: "33333333-3333-4333-8333-333333333333", title: "Hall", widgets: [] },
  { id: "44444444-4444-4444-8444-444444444444", title: "Garden", widgets: [] },
];

let browser, cache, server, root, container;
let Catalog, Provider, act, createElement, createRoot;

before(async () => {
  browser = new Window({ url: "http://localhost/" });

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
    "Event",
    "MouseEvent",
    "MutationObserver",
    "getComputedStyle",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "organizer-catalog-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  ({ OrganizerCatalogWorkspace: Catalog } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/catalog/OrganizerCatalogWorkspace.tsx",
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

  root = null;
  container?.remove();
  await browser.happyDOM.abort();
});

after(async () => {
  await server?.close();
  await browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

async function mount(storefrontPublic) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(
        Provider,
        null,
        createElement(Catalog, { organizerSlug, storefrontPublic }),
      ),
    ),
  );
}

async function click(label, scope = document) {
  const target = [...scope.querySelectorAll("button")].find(
    (button) =>
      (button.getAttribute("aria-label") ?? button.textContent.trim()) ===
      label,
  );

  assert.ok(target, `Missing button ${label}`);
  await act(async () => target.click());
}

async function selectPublication(value) {
  const select = container.querySelector("select");
  assert.equal(
    document.getElementById(select.getAttribute("aria-labelledby")).textContent,
    "Publication status",
  );
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const cardTitles = () =>
  [...container.querySelectorAll("article h2")].map(
    ({ textContent }) => textContent,
  );

test("combines category and publication filters and links only public listings", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [packageListing, venue] }),
  );
  await mount(true);
  assert.deepEqual(cardTitles(), [packageListing.name, venue.name]);
  assert.equal(
    container.querySelector("a").getAttribute("href"),
    `/o/${organizerSlug}/packages/${packageListing.slug}`,
  );
  assert.match(container.textContent, /₱12,000/);
  assert.match(container.textContent, /Davao City.*Up to 120 guests/);

  await selectPublication("draft");
  assert.deepEqual(cardTitles(), [venue.name]);
  assert.equal(container.querySelector("a"), null);
  await click("Packages");
  assert.match(container.textContent, /No draft packages/);
  await click("Show all statuses");
  assert.deepEqual(cardTitles(), [packageListing.name]);
  assert.equal(document.activeElement, container.querySelector("select"));
  await click("Showcases");
  assert.match(container.textContent, /No showcases yet/);
});

test("recovers from a load failure and distinguishes an empty workspace", async (t) => {
  const load = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "Catalog temporarily unavailable." },
      { status: 503 },
    ),
  );

  await mount();
  assert.match(
    container.querySelector('[role="alert"]').textContent,
    /temporarily unavailable/,
  );
  load.mock.mockImplementation(async () => Response.json({ items: [] }));
  await click("Retry");
  assert.match(container.textContent, /No listings yet/);
  assert.equal(container.querySelector('[role="alert"]'), null);
  await click("Packages");
  assert.match(container.textContent, /No packages yet/);
  assert.doesNotMatch(container.textContent, /Add venue/);
  await click("All");
  await click("Add venue");
  assert.match(document.querySelector("dialog").textContent, /Create venue/);
});

test("keeps private thumbnails and venue editing available and reopens the saved section order", async (t) => {
  let savedVenue = {
    ...venue,
    fixedPricePesos: 12500,
    updatedAt: publishedAt,
    sections,
  };
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(request.headers["X-Organizer-Slug"], organizerSlug);

    if (url.endsWith("/admin/organizer-catalog")) {
      return Response.json({ items: [packageListing, venue] });
    }

    assert.ok(url.endsWith(`/admin/venues/${venue.id}`));

    if (request.method === "PUT") {
      const payload = JSON.parse(request.body);
      assert.equal(payload.expectedUpdatedAt, savedVenue.updatedAt);
      assert.equal(payload.fixedPricePesos, 12500);
      assert.equal(payload.thumbnailMediaId, undefined);
      assert.deepEqual(
        payload.sections.map(({ title }) => title),
        ["Garden", "Hall"],
      );
      savedVenue = { ...savedVenue, sections: payload.sections };
    }

    return Response.json(savedVenue);
  });

  await mount();
  assert.equal(container.querySelector("a"), null);
  assert.match(container.textContent, /Your storefront is private/);
  assert.match(
    container.querySelector("img").src,
    /catalog-media\/fixture-photo$/,
  );

  await click(`Edit ${venue.name}`);
  await click(
    "Move section down",
    document.querySelector(".pe-editor-section"),
  );
  await click("Save venue");
  assert.equal(document.querySelector("dialog[open]"), null);
  await click(`Edit ${venue.name}`);
  assert.deepEqual(
    [...document.querySelectorAll(".pe-section-bar input")].map(
      ({ value }) => value,
    ),
    ["Garden", "Hall"],
  );
});
