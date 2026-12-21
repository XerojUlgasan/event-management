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

const serviceListing = {
  ...venue,
  id: "55555555-5555-4555-8555-555555555555",
  slug: "lights-and-sound",
  name: "Lights and Sound",
  collection: "services",
  description: "Full audio and stage lighting.",
  publishedAt,
  pricePesos: 8000,
  hourlyRatePesos: 1500,
  includedHours: 4,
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

const sections = [
  { id: "33333333-3333-4333-8333-333333333333", title: "Hall", widgets: [] },
  { id: "44444444-4444-4444-8444-444444444444", title: "Garden", widgets: [] },
];

const serviceSections = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    title: "Setup",
    widgets: [
      {
        id: "99999999-9999-4999-8999-999999999999",
        type: "photo",
        x: 0,
        y: 0,
        w: 12,
        h: 5,
        markdown: "",
        media: { id: mediaId, source: "upload", kind: "image", url: mediaUrl },
        alt: "Lights photo",
        caption: "",
        autoplay: false,
      },
    ],
  },
];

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
  sections: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Included",
      columns: 24,
      widgets: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          type: "service",
          x: 0,
          y: 0,
          w: 12,
          h: 5,
          markdown: "",
          media: null,
          alt: "",
          caption: "",
          autoplay: false,
          serviceId: serviceListing.id,
          service: {
            id: serviceListing.id,
            slug: serviceListing.slug,
            name: serviceListing.name,
            description: serviceListing.description,
            imageUrl: serviceListing.imageUrl,
          },
          serviceTerms: {
            includedHours: 2,
            hourlyRatePesos: 1000,
          },
        },
      ],
    },
  ],
};

let browser, cache, server, root, container;
let Catalog, PackageEditor, Provider, act, createElement, createRoot;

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
  ({ PackageEditor } = await server.ssrLoadModule(
    "/src/components/catalog/PackageEditor.tsx",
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

async function mountElement(element) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(Provider, null, element)));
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
  const input = scope.querySelector(
    'input[aria-label="Choose card thumbnail"]',
  );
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
  [
    ...container.querySelectorAll(".organizer-catalog-toolbar-actions button"),
  ].map((button) => button.textContent.trim());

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
  assert.deepEqual(cardTitles(), [
    packageListing.name,
    serviceListing.name,
    publishedVenue.name,
    showcaseListing.name,
  ]);
  assert.deepEqual(addButtonLabels(), [
    "Add package",
    "Add service",
    "Add venue",
  ]);

  for (const item of [packageListing, serviceListing, publishedVenue]) {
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

  const showcaseCard = cardByTitle(showcaseListing.name);
  assert.equal(
    showcaseCard.querySelector("a")?.getAttribute("href"),
    `/o/${organizerSlug}/showcases/${showcaseListing.slug}`,
  );
  assert.equal(showcaseCard.querySelector("button"), null);

  assert.match(container.textContent, /₱12,000/);
  assert.match(container.textContent, /Davao City.*Up to 120 guests/);

  await selectPublication("draft");
  assert.match(container.textContent, /No draft listings/);
  await click("Packages");
  assert.deepEqual(addButtonLabels(), ["Add package"]);
  assert.match(container.textContent, /No draft packages/);
  await click("Show all statuses");
  assert.deepEqual(cardTitles(), [packageListing.name]);
  assert.equal(document.activeElement, container.querySelector("select"));
  await click("Services");
  assert.deepEqual(addButtonLabels(), ["Add service"]);
  await click("Venues");
  assert.deepEqual(addButtonLabels(), ["Add venue"]);
  await click("Showcases");
  assert.deepEqual(addButtonLabels(), []);
  assert.deepEqual(cardTitles(), [showcaseListing.name]);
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
    ".organizer-catalog-toolbar-actions button",
  )) {
    assert.equal(button.disabled, true);
  }

  load.mock.mockImplementation(async () => Response.json({ items: [] }));
  await click("Retry");
  assert.match(container.textContent, /No listings yet/);
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.deepEqual(addButtonLabels(), [
    "Add package",
    "Add service",
    "Add venue",
  ]);

  await click("Packages");
  assert.match(container.textContent, /No packages yet/);
  assert.deepEqual(addButtonLabels(), ["Add package"]);
  await click("Add package");
  assert.match(document.querySelector("dialog").textContent, /Create package/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Services");
  assert.match(container.textContent, /No services yet/);
  assert.deepEqual(addButtonLabels(), ["Add service"]);
  await click("Add service");
  assert.match(document.querySelector("dialog").textContent, /Create service/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Venues");
  assert.match(container.textContent, /No venues yet/);
  assert.deepEqual(addButtonLabels(), ["Add venue"]);
  await click("Add venue");
  assert.match(document.querySelector("dialog").textContent, /Create venue/);
  await click("Cancel", document.querySelector("dialog"));

  await click("Showcases");
  assert.match(container.textContent, /No showcases yet/);
  assert.deepEqual(addButtonLabels(), []);
  assert.match(container.textContent, /Choose All to browse/);
});

test("keeps private thumbnails and venue editing available from All and Venues", async (t) => {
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

  await mount(false);
  assert.equal(container.querySelector("a"), null);
  assert.match(container.textContent, /Your storefront is private/);
  assert.match(
    container.querySelector("img").src,
    /catalog-media\/fixture-photo$/,
  );

  // Edit from All tab
  await click(`Edit ${venue.name}`);
  await click(
    "Move section down",
    document.querySelector(".pe-editor-section"),
  );
  await click("Save venue");
  assert.equal(document.querySelector("dialog[open]"), null);

  // Switch to Venues tab and reopen
  await click("Venues");
  await click(`Edit ${venue.name}`);
  assert.deepEqual(
    [...document.querySelectorAll(".pe-section-bar input")].map(
      ({ value }) => value,
    ),
    ["Garden", "Hall"],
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
        sections: body.sections,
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
      assert.equal(body.hourlyRatePesos, 3000);
      assert.equal(body.fixedPricePesos, null);
      assert.equal(body.includedHours, null);
      const created = {
        ...serviceListing,
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        slug: "acoustic-duo",
        name: body.name,
        description: body.description,
        imageUrl: mediaUrl,
        pricePesos: null,
        hourlyRatePesos: body.hourlyRatePesos,
        includedHours: null,
      };
      items.push(created);

      return Response.json({
        ...created,
        sections: body.sections,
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
  await click("Add package");
  const pkgDialog = document.querySelector("dialog");
  await typeField("Package name", "Sunset Package", pkgDialog);
  await typeField("Maximum guests", "80", pkgDialog);
  await typeField("Total price (PHP)", "25000", pkgDialog);
  await typeField("Description", "Golden hour celebration.", pkgDialog);
  await uploadThumbnail(pkgDialog);
  await click("Continue to editor", pkgDialog);
  await click("Save changes");
  assert.equal(document.querySelector("dialog[open]"), null);
  assert.deepEqual(cardTitles(), ["Sunset Package"]);

  // Create service
  await click("All");
  await click("Add service");
  const svcDialog = document.querySelector("dialog");
  await typeField("Service name", "Acoustic Duo", svcDialog);
  await typeField("Hourly rate (PHP)", "3000", svcDialog);
  await typeField("Description", "Live duo for dinner.", svcDialog);
  await uploadThumbnail(svcDialog);
  await click("Continue to editor", svcDialog);
  await click("Use thumbnail");
  await click("Save changes");
  assert.equal(document.querySelector("dialog[open]"), null);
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
    hourlyRatePesos: 1500,
    fixedPricePesos: 8000,
    includedHours: 4,
    sections: structuredClone(serviceSections),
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
          sections: payload.sections,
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
  assert.equal(container.querySelector("a"), null);

  // Edit package -> verify reference picker & service terms stay organizer-scoped
  await click(`Edit ${packageListing.name}`);
  const pkgNameInput = document.querySelector(
    'input[aria-label="Package name"]',
  );
  assert.equal(pkgNameInput.value, packageListing.name);

  // Open details dialog and verify saved thumbnail is restored
  await click("Package details");
  assert.match(
    document.querySelector(".thumbnail-field img").src,
    new RegExp(mediaId),
  );
  await click("Done");

  // Open reference picker -> must use /admin/organizer-catalog and filter archived
  await click("Change featured service");
  await act(() => browser.happyDOM.waitUntilComplete());

  const picker = [...document.querySelectorAll("dialog")].find((d) =>
    d.textContent.includes("Choose a service"),
  );

  assert.ok(picker, "Missing reference picker dialog");
  assert.match(picker.textContent, /Lights and Sound/);
  assert.doesNotMatch(picker.textContent, /Archived Audio/);
  assert.doesNotMatch(picker.textContent, /Reception Package/);
  assert.equal(
    picker
      .querySelector('button[aria-pressed="true"]')
      ?.textContent.includes("Lights and Sound"),
    true,
  );
  await click("Done", picker);

  // Reset included service terms -> must use getOrganizerServicePricing
  await click("Included service settings");
  await click("Reset to defaults");
  await click("Save settings");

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
  assert.equal(document.querySelector("dialog[open]"), null);
  assert.equal(putPackageCount, 2);
  assert.ok(cardByTitle("Updated Reception"));

  // Cancel service edit leaves saved card intact
  await click(`Edit ${serviceListing.name}`);
  const svcNameInput = document.querySelector(
    'input[aria-label="Service name"]',
  );
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(svcNameInput, "Discarded Name");
    svcNameInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Cancel");
  assert.equal(document.querySelector("dialog[open]"), null);
  assert.ok(cardByTitle(serviceListing.name));
  assert.equal(cardByTitle("Discarded Name"), undefined);
});

test("keeps legacy admin and private proposal PackageEditor reference pickers on default routes", async (t) => {
  const seenUrls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    seenUrls.push(String(url));

    if (String(url).includes("/admin/services/")) {
      return Response.json({
        id: serviceListing.id,
        slug: serviceListing.slug,
        name: serviceListing.name,
        description: serviceListing.description,
        imageUrl: null,
        hourlyRatePesos: 1500,
        fixedPricePesos: 8000,
        includedHours: 4,
        sections: [],
        eventType: null,
        archivedAt: null,
        createdAt: publishedAt,
        updatedAt: publishedAt,
        publishedAt,
      });
    }

    if (String(url).includes("/admin/services")) {
      return Response.json({
        services: [
          {
            ...serviceListing,
            hourlyRatePesos: 1500,
            fixedPricePesos: 8000,
            includedHours: 4,
            sections: [],
            eventType: null,
            createdAt: publishedAt,
            updatedAt: publishedAt,
          },
        ],
        nextCursor: null,
        counts: { active: 1, archived: 0, filtered: 1 },
      });
    }

    throw new Error(`Unexpected URL ${url}`);
  });

  // Private proposal caller passes organizerSlug + saveCustom (no catalogScope)
  await mountElement(
    createElement(PackageEditor, {
      initial: packageWithServiceRecord,
      organizerSlug: "private-org",
      saveCustom: async () => {},
      onClose: () => {},
      onSaved: () => {},
    }),
  );
  await click("Change featured service");
  await act(() => browser.happyDOM.waitUntilComplete());
  assert.ok(
    seenUrls.some((url) => url.includes("/admin/services?")),
    `Expected legacy /admin/services, saw ${seenUrls.join(", ")}`,
  );
  assert.ok(
    seenUrls.every((url) => !url.includes("/admin/organizer-catalog")),
    `Private proposal unexpectedly hit organizer catalog: ${seenUrls.join(", ")}`,
  );

  const picker = [...document.querySelectorAll("dialog")].find((d) =>
    d.textContent.includes("Choose a service"),
  );

  await click("Done", picker);
  await click("Included service settings");
  await click("Reset to defaults");
  assert.ok(
    seenUrls.some((url) =>
      url.endsWith(`/admin/services/${serviceListing.id}`),
    ),
    `Expected legacy service defaults route, saw ${seenUrls.join(", ")}`,
  );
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
  assert.equal(document.querySelector("dialog"), null);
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
