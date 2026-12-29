import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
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

const serviceListing = {
  ...venue,
  id: "55555555-5555-4555-8555-555555555555",
  slug: "lights-and-sound",
  name: "Lights and Sound",
  collection: "services",
  description: "Full audio and stage lighting.",
  publishedAt,
  pricePesos: null,
  pricing: {
    pricingMode: "base_excess",
    basePriceMinor: 800000,
    includedPax: null,
    includedMinutes: 240,
    extraPaxRateMinor: null,
    extraHourRateMinor: 150000,
  },
  location: null,
  maxGuests: null,
};

const archivedServiceListing = {
  ...serviceListing,
  id: "66666666-6666-4666-8666-666666666666",
  slug: "old-audio",
  name: "Archived Audio",
  archivedAt: publishedAt,
};

const showcaseListing = {
  ...venue,
  id: "77777777-7777-4777-8777-777777777777",
  slug: "spring-wedding",
  name: "Spring Wedding",
  collection: "showcases",
  description: "Evening garden wedding.",
  publishedAt,
  pricePesos: null,
  location: null,
  maxGuests: null,
};

const mediaId = "88888888-8888-4888-8888-888888888888";

const mediaUrl = `/v1/catalog-media/${mediaId}`;

const packageWithServiceRecord = {
  id: packageListing.id,
  slug: packageListing.slug,
  name: packageListing.name,
  description: packageListing.description,
  imageUrl: mediaUrl,
  maxGuests: 150,
  price: { kind: "fixed", currency: "PHP", amountMinor: 1200000 },
  eventType: null,
  packageType: "catalog",
  customForBookingRequestId: null,
  archivedAt: null,
  createdAt: publishedAt,
  updatedAt: publishedAt,
  publishedAt,
  contents: {
    inclusions: [
      { type: "service", service_id: serviceListing.id, minutes: 120 },
    ],
    exclusions: [],
  },
};

let browser, cache, server, root, container;
let Catalog, Provider, act, createElement, createRoot;

before(async () => {
  browser = new Window({ url: "http://localhost/" });
  browser.confirm = () => true;

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLDialogElement",
    "File",
    "FormData",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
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
  globalThis.confirm = () => true;

  if (!globalThis.URL.createObjectURL) {
    globalThis.URL.createObjectURL = () => "blob:fixture";
    globalThis.URL.revokeObjectURL = () => {};
  }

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

async function mount(storefrontPublic, slug = organizerSlug) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(
        Provider,
        null,
        createElement(Catalog, { organizerSlug: slug, storefrontPublic }),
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

async function typeField(labelText, value, scope = document) {
  const label = [...scope.querySelectorAll("label")].find((el) =>
    el.textContent.trim().startsWith(labelText),
  );

  assert.ok(label, `Missing label ${labelText}`);
  const control =
    document.getElementById(label.getAttribute("for")) ??
    label.querySelector("input, textarea");
  assert.ok(control, `Missing control for ${labelText}`);
  const proto =
    control.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
  await act(async () => {
    setter.call(control, value);
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function uploadThumbnail(scope = document) {
  const input = scope.querySelector('input[aria-label="Choose photos"]');
  assert.ok(input, "Missing thumbnail file input");
  const file = new File([new Uint8Array([137, 80, 78, 71])], "cover.png", {
    type: "image/png",
  });
  Object.defineProperty(input, "files", {
    value: [file],
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const addButtonLabels = () =>
  [...container.querySelectorAll(".organizer-catalog-heading button")]
    .filter((button) => !button.closest("[hidden]"))
    .map((button) => button.textContent.trim());

const listingRows = () => [
  ...container.querySelectorAll(".organizer-catalog-row"),
];

async function selectListing(item) {
  const row = listingRows().find(
    (button) => button.querySelector("strong").textContent === item.name,
  );

  assert.ok(row, `Missing listing ${item.name}`);
  await act(async () => row.click());
  assert.equal(row.getAttribute("aria-pressed"), "true");
  assert.deepEqual(cardTitles(), [item.name]);
}

async function selectPublication(value) {
  const select = container.querySelector(
    'select[aria-label="Publication status"]',
  );
  assert.ok(select);
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const cardTitles = () =>
  [...container.querySelectorAll("article h2")].map(
    ({ textContent }) => textContent,
  );

const cardByTitle = (title) =>
  [...container.querySelectorAll("article")].find(
    (article) => article.querySelector("h2")?.textContent === title,
  );

test("combines category and publication filters and shows View listing independently of Edit", async (t) => {
  const publishedVenue = { ...venue, publishedAt };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      items: [packageListing, serviceListing, publishedVenue, showcaseListing],
    }),
  );
  await mount(true);
  assert.deepEqual(cardTitles(), [packageListing.name]);
  assert.deepEqual(
    listingRows().map((row) => row.querySelector("strong").textContent),
    [
      packageListing.name,
      serviceListing.name,
      publishedVenue.name,
      showcaseListing.name,
    ],
  );
  assert.deepEqual(addButtonLabels(), ["Add listing"]);
  await click("Add listing");
  assert.deepEqual(addButtonLabels(), [
    "Add listing",
    "Add package",
    "Add service",
    "Add venue",
    "Add showcase",
  ]);

  await click("Add listing");
  assert.deepEqual(addButtonLabels(), ["Add listing"]);

  for (const item of [packageListing, serviceListing, publishedVenue]) {
    await selectListing(item);

    if (item.collection === "venues") {
      assert.match(container.textContent, /Davao City/);
      assert.match(container.textContent, /Up to 120 guests/);
    }

    const card = cardByTitle(item.name);
    assert.equal(
      card.querySelector("a")?.getAttribute("href"),
      `/o/${organizerSlug}/${item.collection}/${item.slug}`,
    );
    assert.ok(
      card.querySelector(`button[aria-label="Edit ${item.name}"]`),
      `Missing Edit button on ${item.name}`,
    );
  }

  await selectListing(showcaseListing);
  const showcaseCard = cardByTitle(showcaseListing.name);
  assert.equal(
    showcaseCard.querySelector("a")?.getAttribute("href"),
    `/o/${organizerSlug}/showcases/${showcaseListing.slug}`,
  );
  assert.ok(
    showcaseCard.querySelector(
      `button[aria-label="Edit ${showcaseListing.name}"]`,
    ),
  );
  assert.match(showcaseCard.textContent, /Unpublish/);
  assert.doesNotMatch(showcaseCard.textContent, /Archive|Delete/);

  assert.match(container.textContent, /₱12,000/);

  await selectPublication("draft");
  assert.match(container.textContent, /No draft listings/);
  await click("Packages");
  assert.deepEqual(addButtonLabels(), ["Add package"]);
  assert.match(container.textContent, /No draft packages/);
  await click("Show all statuses");
  assert.deepEqual(cardTitles(), [packageListing.name]);
  assert.ok(
    document.activeElement ===
      container.querySelector('select[aria-label="Publication status"]'),
  );
  await click("Services");
  assert.deepEqual(addButtonLabels(), ["Add service"]);
  await click("Venues");
  assert.deepEqual(addButtonLabels(), ["Add venue"]);
  await click("Showcases");
  assert.deepEqual(addButtonLabels(), ["Add showcase"]);
  assert.deepEqual(cardTitles(), [showcaseListing.name]);
});

test("filters and Add listing become interactive when the initial catalog arrives", async (t) => {
  const response = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", () => response.promise);
  await mount(true);

  const controls = () => [
    ...container.querySelectorAll(
      ".organizer-catalog-filters :is(button,select), button[aria-label='Add listing']",
    ),
  ];

  assert.match(container.textContent, /Loading catalog/);
  assert.equal(controls().length, 7);
  assert.ok(controls().every((control) => control.disabled));
  await act(async () =>
    response.resolve(Response.json({ items: [serviceListing] })),
  );
  assert.ok(controls().every((control) => !control.disabled));
  await click("Services");
  assert.deepEqual(addButtonLabels(), ["Add service"]);
});

test("recovers from a load failure and distinguishes empty workspace add actions per tab", async (t) => {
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

  for (const button of container.querySelectorAll(
    ".organizer-catalog-heading button",
  )) {
    assert.equal(button.disabled, true);
  }

  load.mock.mockImplementation(async () => Response.json({ items: [] }));
  await click("Retry");
  assert.match(container.textContent, /No listings yet/);
  assert.ok(!container.querySelector('[role="alert"]'));
  assert.deepEqual(addButtonLabels(), ["Add listing"]);
  await click("Add listing");
  assert.deepEqual(addButtonLabels(), [
    "Add listing",
    "Add package",
    "Add service",
    "Add venue",
    "Add showcase",
  ]);

  await click("Packages");
  assert.match(container.textContent, /No packages yet/);
  assert.deepEqual(addButtonLabels(), ["Add package"]);
  await click("Add package");
  assert.match(document.querySelector("dialog").textContent, /New package/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Services");
  assert.match(container.textContent, /No services yet/);
  assert.deepEqual(addButtonLabels(), ["Add service"]);
  await click("Add service");
  assert.match(document.querySelector("dialog").textContent, /New service/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Venues");
  assert.match(container.textContent, /No venues yet/);
  assert.deepEqual(addButtonLabels(), ["Add venue"]);
  await click("Add venue");
  assert.match(document.querySelector("dialog").textContent, /New venue/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Showcases");
  assert.match(container.textContent, /No showcases yet/);
  assert.deepEqual(addButtonLabels(), ["Add showcase"]);
  await click("Add showcase");
  const editor = document.querySelector('dialog[aria-label="Showcase editor"]');
  assert.match(editor.textContent, /New showcase/);
  const preview = editor.querySelector('[aria-label="Live preview"]');
  await typeField("Title", "Garden dinner", editor);
  assert.match(preview.textContent, /Garden dinner/);
  await click("Discard", editor);
  assert.match(preview.textContent, /Untitled showcase/);
  await click("Cancel", editor);
});

test("admin keeps the compact showcase dialog and its own update endpoint", async (t) => {
  const { ShowcasesPage } = await server.ssrLoadModule(
    "/src/components/workspaces/admin/showcases/ShowcasesPage.tsx",
  );
  const item = {
    id: showcaseListing.id,
    title: showcaseListing.name,
    description: showcaseListing.description,
    coverMediaId: "cover",
    coverUrl: "/v1/showcase-media/cover",
    coverMimeType: "image/jpeg",
    publishedAt,
    updatedAt: publishedAt,
    media: [],
  };
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    if (request.method === "GET")
      return Response.json({ showcases: [item], nextCursor: null });

    writes.push([
      request.method,
      new URL(url).pathname,
      JSON.parse(request.body),
    ]);

    return Response.json(item);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(Provider, null, createElement(ShowcasesPage))),
  );
  await click("Edit ↗");
  const dialog = document.querySelector("dialog.showcase-editor-dialog");
  assert.ok(dialog);
  assert.ok(!dialog.querySelector('[aria-label="Live preview"]'));
  await typeField("Title", "Admin update", dialog);
  await click("Save changes", dialog);
  assert.deepEqual(writes, [
    [
      "PATCH",
      `/v1/admin/showcase-records/${item.id}`,
      {
        title: "Admin update",
        description: item.description,
        coverMediaId: item.coverMediaId,
        mediaIds: [],
        expectedUpdatedAt: item.updatedAt,
      },
    ],
  ]);
  assert.ok(!document.querySelector("dialog[open]"));
});

test("keeps private thumbnails and venue editing available from All and Venues", async (t) => {
  let savedVenue = {
    ...venue,
    fixedPricePesos: 12500,
    updatedAt: publishedAt,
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
      assert.ok(!("sections" in payload));
    }

    return Response.json(savedVenue);
  });

  await mount(false);
  assert.ok(!container.querySelector("a"));
  assert.match(container.textContent, /Your storefront is private/);
  assert.match(
    container.querySelector("img").src,
    /catalog-media\/fixture-photo$/,
  );

  // Edit from All tab
  await selectListing(venue);
  await click(`Edit ${venue.name}`);
  await click("Save changes");
  assert.equal(document.querySelector(".pe-error")?.textContent, undefined);
  assert.ok(!document.querySelector("dialog[open]"));

  // Switch to Venues tab and reopen
  await click("Venues");
  await click(`Edit ${venue.name}`);
  assert.equal(
    document.querySelector("input[data-editor-name]").value,
    venue.name,
  );
});

test("creates a package and a service via setup dialog and organizer endpoints and refreshes cards", async (t) => {
  const items = [];
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({
      url,
      method: request.method,
      slug: request.headers["X-Organizer-Slug"],
    });
    assert.equal(request.headers["X-Organizer-Slug"], organizerSlug);

    if (url.endsWith("/admin/organizer-catalog")) {
      return Response.json({ items });
    }

    if (url.endsWith("/admin/catalog-media") && request.method === "POST") {
      return Response.json({
        id: mediaId,
        source: "upload",
        kind: "image",
        url: mediaUrl,
      });
    }

    if (
      url.endsWith("/admin/organizer-catalog/packages") &&
      request.method === "POST"
    ) {
      const body = JSON.parse(request.body);
      assert.equal(body.thumbnailMediaId, mediaId);
      assert.equal(body.name, "Sunset Package");
      assert.equal(body.maxGuests, 80);
      assert.equal(body.price.amountMinor, 2500000);
      const created = {
        ...packageListing,
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        slug: "sunset-package",
        name: body.name,
        description: body.description,
        imageUrl: mediaUrl,
        maxGuests: body.maxGuests,
        pricePesos: 25000,
      };
      items.push(created);

      return Response.json({
        ...created,
        price: body.price,
        eventType: null,
        packageType: "catalog",
        customForBookingRequestId: null,
        createdAt: publishedAt,
        updatedAt: publishedAt,
      });
    }

    if (
      url.endsWith("/admin/organizer-catalog/services") &&
      request.method === "POST"
    ) {
      const body = JSON.parse(request.body);
      assert.equal(body.thumbnailMediaId, mediaId);
      assert.equal(body.name, "Acoustic Duo");
      assert.equal(body.basePriceMinor, 300000);
      assert.ok(!("sections" in body));
      assert.equal(body.pricingMode, "base_excess");
      const created = {
        ...serviceListing,
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        slug: "acoustic-duo",
        name: body.name,
        description: body.description,
        imageUrl: mediaUrl,
        pricePesos: null,
        pricing: {
          ...serviceListing.pricing,
          basePriceMinor: body.basePriceMinor,
          includedMinutes: null,
          extraHourRateMinor: null,
        },
      };
      items.push(created);

      return Response.json({
        ...created,
        eventType: null,
        createdAt: publishedAt,
        updatedAt: publishedAt,
      });
    }

    throw new Error(`Unexpected request ${request.method} ${url}`);
  });

  await mount(true);
  assert.match(container.textContent, /No listings yet/);

  // Create package
  await click("Add listing");
  await click("Add package");
  const pkgDialog = document.querySelector("dialog");
  await typeField("Package name", "Sunset Package", pkgDialog);
  await typeField("Guests included", "80", pkgDialog);
  await typeField("Base price", "25000", pkgDialog);
  await typeField("Description", "Golden hour celebration.", pkgDialog);
  await uploadThumbnail(pkgDialog);
  await click("Save changes");
  assert.ok(!document.querySelector("dialog[open]"));
  assert.deepEqual(cardTitles(), ["Sunset Package"]);

  // Create service
  await click("All");
  await click("Add listing");
  await click("Add service");
  const svcDialog = document.querySelector("dialog");
  await typeField("Service name", "Acoustic Duo", svcDialog);
  await typeField("Base price", "3000", svcDialog);
  await typeField("Description", "Live duo for dinner.", svcDialog);
  await uploadThumbnail(svcDialog);
  await click("Save changes");
  assert.equal(document.querySelector(".pe-error")?.textContent, undefined);
  assert.ok(!document.querySelector("dialog[open]"));
  assert.deepEqual(cardTitles(), ["Acoustic Duo"]);

  assert.ok(calls.every((call) => call.slug === organizerSlug));
});

test("edits package and service, recovers inline on failed save, retries without duplicates, and preserves data on cancel", async (t) => {
  let pkgRecord = structuredClone(packageWithServiceRecord);
  let svcRecord = {
    id: serviceListing.id,
    slug: serviceListing.slug,
    name: serviceListing.name,
    description: serviceListing.description,
    imageUrl: mediaUrl,
    ...serviceListing.pricing,
    rateUnit: null,
    eventType: null,
    archivedAt: null,
    createdAt: publishedAt,
    updatedAt: "2026-12-01T01:00:00.000Z",
    publishedAt,
  };
  let failPackageSave = true;
  let putPackageCount = 0;

  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(request.headers["X-Organizer-Slug"], organizerSlug);

    if (url.endsWith("/admin/organizer-catalog")) {
      return Response.json({
        items: [
          {
            ...packageListing,
            name: pkgRecord.name,
            imageUrl: pkgRecord.imageUrl,
          },
          {
            ...serviceListing,
            name: svcRecord.name,
            imageUrl: svcRecord.imageUrl,
          },
          archivedServiceListing,
        ],
      });
    }

    if (url.endsWith(`/admin/organizer-catalog/packages/${pkgRecord.id}`)) {
      if (request.method === "GET") return Response.json(pkgRecord);

      if (request.method === "PUT") {
        putPackageCount++;
        const payload = JSON.parse(request.body);
        assert.equal(payload.expectedUpdatedAt, pkgRecord.updatedAt);
        assert.equal(payload.thumbnailMediaId, undefined);

        if (failPackageSave) {
          failPackageSave = false;

          return Response.json(
            { error: "Temporary save failure." },
            { status: 500 },
          );
        }

        pkgRecord = {
          ...pkgRecord,
          name: payload.name,
          contents: payload.contents,
          updatedAt: "2026-12-01T02:00:00.000Z",
        };

        return Response.json(pkgRecord);
      }
    }

    if (url.endsWith(`/admin/organizer-catalog/services/${svcRecord.id}`)) {
      if (request.method === "GET") return Response.json(svcRecord);

      if (request.method === "PUT") {
        const payload = JSON.parse(request.body);
        assert.equal(payload.expectedUpdatedAt, svcRecord.updatedAt);
        assert.equal(payload.thumbnailMediaId, undefined);
        svcRecord = {
          ...svcRecord,
          name: payload.name,
          updatedAt: "2026-12-01T03:00:00.000Z",
        };

        return Response.json(svcRecord);
      }
    }

    throw new Error(`Unexpected request ${request.method} ${url}`);
  });

  await mount(false);
  assert.ok(!container.querySelector("a"));

  // Edit package -> its saved contents go back unchanged
  await click(`Edit ${packageListing.name}`);
  const pkgNameInput = document.querySelector("input[data-editor-name]");
  assert.equal(pkgNameInput.value, packageListing.name);

  // The saved cover is restored into the photo strip
  assert.match(
    document.querySelector(".ui-photo-strip img").src,
    new RegExp(mediaId),
  );

  // Trigger failed save -> stays open with unsaved values and last saved card intact
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(pkgNameInput, "Updated Reception");
    pkgNameInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Save changes");
  assert.match(
    document.querySelector("dialog .pe-error").textContent,
    /Temporary save failure/,
  );
  assert.equal(pkgNameInput.value, "Updated Reception");
  assert.ok(cardByTitle(packageListing.name));

  // Retry succeeds on the same record without duplicates
  await click("Save changes");
  assert.ok(!document.querySelector("dialog[open]"));
  assert.equal(putPackageCount, 2);
  assert.deepEqual(pkgRecord.contents, packageWithServiceRecord.contents);
  assert.ok(cardByTitle("Updated Reception"));

  // Cancel service edit leaves saved card intact
  await selectListing(serviceListing);
  await click(`Edit ${serviceListing.name}`);
  const svcNameInput = document.querySelector("input[data-editor-name]");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(svcNameInput, "Discarded Name");
    svcNameInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Cancel");
  assert.ok(!document.querySelector("dialog[open]"));
  assert.ok(cardByTitle(serviceListing.name));
  assert.ok(!cardByTitle("Discarded Name"));
});

test("isolates cross-organizer requests and surfaces denied load errors without mutating cards", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    seen.push({ url: String(url), slug: request.headers["X-Organizer-Slug"] });

    if (String(url).endsWith("/admin/organizer-catalog")) {
      return Response.json({
        items:
          request.headers["X-Organizer-Slug"] === "org-a"
            ? [packageListing]
            : [serviceListing],
      });
    }

    return Response.json({ error: "Listing not found." }, { status: 404 });
  });

  await mount(false, "org-a");
  assert.deepEqual(cardTitles(), [packageListing.name]);
  await click(`Edit ${packageListing.name}`);
  assert.ok(!document.querySelector("dialog"));
  assert.deepEqual(cardTitles(), [packageListing.name]);

  await act(async () =>
    root.render(
      createElement(
        Provider,
        null,
        createElement(Catalog, {
          organizerSlug: "org-b",
          storefrontPublic: false,
        }),
      ),
    ),
  );
  assert.deepEqual(cardTitles(), [serviceListing.name]);
  assert.equal(seen[seen.length - 1].slug, "org-b");
});

test("uses organizer scope for catalog removal and displays reference conflicts", async (t) => {
  let items = [packageListing, serviceListing, venue];
  let serviceConflict = true;
  const writes = [];

  t.mock.method(globalThis, "fetch", async (url, request) => {
    const path = new URL(String(url)).pathname;
    assert.equal(request.headers["X-Organizer-Slug"], organizerSlug);

    if (path === "/v1/admin/organizer-catalog" && request.method === "GET")
      return Response.json({
        organizer: { id: venue.id, slug: organizerSlug, name: "Catalog test" },
        items,
      });

    writes.push([request.method, path]);

    if (
      path === `/v1/admin/organizer-catalog/services/${serviceListing.id}` &&
      request.method === "DELETE"
    ) {
      if (serviceConflict) {
        serviceConflict = false;

        return Response.json(
          { error: "Referenced services cannot be deleted" },
          { status: 409 },
        );
      }

      items = items.filter(({ id }) => id !== serviceListing.id);

      return new Response(null, { status: 204 });
    }

    for (const [item, prefix] of [
      [packageListing, "organizer-catalog/packages"],
      [venue, "venues"],
    ]) {
      if (
        path === `/v1/admin/${prefix}/${item.id}/archive` &&
        request.method === "POST"
      ) {
        items = items.filter(({ id }) => id !== item.id);

        return Response.json({ ...item, archivedAt: publishedAt });
      }
    }

    throw new Error(`Unexpected request ${request.method} ${path}`);
  });

  async function choose(item, label) {
    await selectListing(item);
    const card = cardByTitle(item.name);
    await click(`More actions for ${item.name}`, card);
    await click(label, card);
    const dialog = document.querySelector("dialog[open]");

    assert.ok(dialog);
    assert.match(dialog.textContent, new RegExp(`${label} ${item.name}`));

    return dialog;
  }

  await mount(true);
  await selectListing(venue);
  await click(`More actions for ${venue.name}`);
  const venueActions = cardByTitle(venue.name).querySelector('[role="group"]');

  assert.ok(venueActions);
  assert.deepEqual(
    [...venueActions.querySelectorAll("button")].map((button) =>
      button.textContent.trim(),
    ),
    ["Archive"],
  );
  await click("Cancel", await choose(packageListing, "Archive"));
  assert.equal(writes.length, 0);
  await click("Archive", await choose(packageListing, "Archive"));
  assert.ok(
    !listingRows().some((row) => row.textContent.includes(packageListing.name)),
  );

  const confirmService = await choose(serviceListing, "Delete");

  await click("Delete", confirmService);

  const conflictAlerts = [
    ...document.querySelectorAll('[role="alert"]'),
  ].filter((alert) =>
    alert.textContent.includes("Referenced services cannot be deleted"),
  );

  assert.equal(conflictAlerts.length, 1);
  assert.ok(confirmService.contains(conflictAlerts[0]));
  assert.ok(cardByTitle(serviceListing.name));
  await click("Delete", confirmService);
  assert.ok(
    !listingRows().some((row) => row.textContent.includes(serviceListing.name)),
  );

  await click("Archive", await choose(venue, "Archive"));
  assert.ok(!listingRows().some((row) => row.textContent.includes(venue.name)));
  assert.deepEqual(writes, [
    [
      "POST",
      `/v1/admin/organizer-catalog/packages/${packageListing.id}/archive`,
    ],
    ["DELETE", `/v1/admin/organizer-catalog/services/${serviceListing.id}`],
    ["DELETE", `/v1/admin/organizer-catalog/services/${serviceListing.id}`],
    ["POST", `/v1/admin/venues/${venue.id}/archive`],
  ]);
});

for (const [collection, component, listing] of [
  ["packages", "PackagesPage", packageWithServiceRecord],
  [
    "services",
    "ServicesPage",
    { ...serviceListing, ...serviceListing.pricing },
  ],
]) {
  test(`legacy ${collection} page archives and deletes through admin endpoints`, async (t) => {
    const { [component]: Page } = await server.ssrLoadModule(
      `/src/components/workspaces/admin/catalog/${component}.tsx`,
    );
    const path = `/v1/admin/${collection}`;
    const listingPath = `${path}/${listing.id}`;
    const writes = [];
    let row = listing;

    t.mock.method(globalThis, "fetch", async (url, request) => {
      const { pathname, searchParams } = new URL(String(url));

      assert.equal(request.headers["X-Organizer-Slug"], undefined);

      if (pathname === path && request.method === "GET") {
        const archived = searchParams.get("archived") === "archived";
        const rows = row && Boolean(row.archivedAt) === archived ? [row] : [];

        return Response.json({
          [collection]: rows,
          nextCursor: null,
          counts: {
            active: row && !row.archivedAt ? 1 : 0,
            archived: row?.archivedAt ? 1 : 0,
            filtered: rows.length,
          },
        });
      }

      writes.push([request.method, pathname]);

      if (pathname === `${listingPath}/archive` && request.method === "POST") {
        row = { ...row, archivedAt: publishedAt };

        return Response.json(row);
      }

      if (pathname === listingPath && request.method === "DELETE") {
        row = null;

        return new Response(null, { status: 204 });
      }

      throw new Error(`Unexpected request ${request.method} ${pathname}`);
    });

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root.render(createElement(Provider, null, createElement(Page))),
    );

    async function remove(action) {
      const card = cardByTitle(listing.name);

      assert.ok(card);
      await act(async () => card.querySelector("summary").click());
      await click(action, card);

      if (collection === "services") {
        const dialog = document.querySelector("dialog[open]");

        assert.ok(dialog);
        await click(action, dialog);
      }
    }

    await remove("Archive");
    assert.ok(!cardByTitle(listing.name));
    const archives = container.querySelector(
      'button[data-tab-value="Archives"]',
    );

    assert.ok(archives);
    await act(async () => archives.click());
    await remove("Delete");
    assert.ok(!cardByTitle(listing.name));
    assert.deepEqual(writes, [
      ["POST", `${listingPath}/archive`],
      ["DELETE", listingPath],
    ]);
  });
}

test("subscription: catalog list and each editor stop writing", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      items: [packageListing, serviceListing, { ...venue, publishedAt }],
    }),
  );
  const access = await subscriptionHarness(server, { createElement, act });

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(
        Provider,
        null,
        access.wrap(
          createElement(Catalog, { organizerSlug, storefrontPublic: true }),
        ),
      ),
    ),
  );

  const find = (selector) => container.querySelector(selector);

  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

  const creators = () => [
    ...container.querySelectorAll(
      '.organizer-catalog-heading [role="group"] button',
    ),
  ];

  const listControls = () => [
    find('button[aria-label="Add listing"]'),
    ...creators(),
    find('button[aria-label^="Edit "]'),
    find('button[aria-label^="More actions"]'),
  ];

  const total = creators().length;

  assert.equal(total, 4);

  for (const control of listControls())
    assert.equal(access.off(control), false, control.outerHTML.slice(0, 160));

  assert.match(container.textContent, /View listing/);
  await access.set("expired");
  assert.doesNotMatch(container.textContent, /View listing/);
  assert.match(container.textContent, /Your storefront is closed/);

  for (const control of listControls()) access.blocked(control);

  await access.noWrite(listControls()[0]);
  await access.noWrite(creators()[0]);
  assert.ok(!find(".pe-studio-editor"));
  await access.set("active");

  for (let index = 0; index < total; index++) {
    await click("Add listing");
    await act(async () => creators()[index].click());

    const editor = () => document.querySelector(".pe-studio-editor");

    const save = () =>
      [...editor().querySelectorAll(".pes-actions button")].at(-1);

    assert.equal(access.off(save()), false);
    await access.set("grace");
    access.blocked(save());
    await access.noWrite(save());
    await access.noWrite(editor().querySelector('[aria-label="Cancel"]'));
    assert.ok(!editor());
    await access.set("active");
  }

  await click(`More actions for ${packageListing.name}`);
  const menuItem = [
    ...find('article [role="group"]').querySelectorAll("button"),
  ].at(-1);

  await act(async () => menuItem.click());

  const confirm = () =>
    [...document.querySelectorAll("dialog[open] button")].find((button) =>
      /^(Archive|Delete)$/.test(button.textContent),
    );

  await access.set("expired");
  access.blocked(confirm());
  await access.noWrite(confirm());
});
