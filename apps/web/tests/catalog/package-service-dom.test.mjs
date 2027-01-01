import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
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
let root, container, requests;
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
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const { pathname } = new URL(url);

    const organizer = { id: "team", slug: "studio", name: "Studio" };

    if (pathname.endsWith("/organizer-directory"))
      return json({ organizers: [organizer] });

    if (pathname.endsWith("/organizers/studio/catalog"))
      return json({
        organizer,
        items: [
          { ...packageItem, collection: "packages", pricePesos: 10000 },
          {
            ...service,
            imageUrl: "/photos/photo.jpg",
            collection: "services",
            pricing: service,
          },
        ],
      });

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
    plugins: [
      {
        name: "venue-map-without-webgl",
        load(id) {
          if (id.endsWith("/catalog/VenueMap.tsx"))
            return `
          import { useEffect } from "react";
          export function VenueMap({ pin, onChange, onReadyChange }) {
            useEffect(() => onReadyChange?.(true), [onReadyChange]);
            return onChange
              ? <button type="button" onClick={() => onChange({ latitude: 7, longitude: 125 })}>Drop test pin</button>
              : <output data-map>{JSON.stringify(pin)}</output>;
          }
        `;
        },
      },
    ],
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

for (const [kind, item, details, dismiss] of [
  [
    "package",
    packageItem,
    ["₱10,000", "100 guests included", "Wedding"],
    "cancel",
  ],
  [
    "service",
    service,
    ["₱5,000 for 4 hours", "₱900 / additional hour"],
    "close",
  ],
]) {
  test(`customer ${kind} card opens the existing preview and regains focus`, async () => {
    await render(CustomerCatalogPage, { search: `?catalog=${kind}s` });

    const card = container.querySelector(".discovery-grid article");
    const trigger = button(`Open ${item.name}`);
    assert.ok(card);
    const controls = card.querySelectorAll("button, a, summary");
    assert.equal(controls.length, 2);
    assert.ok(controls[0] === trigger);
    assert.ok(controls[1] === button("Save " + item.name));
    assert.equal(trigger.type, "button");
    assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
    assert.equal(card.querySelector("h3").textContent, item.name);
    await click("Save " + item.name);
    assert.equal(
      button("Unsave " + item.name).getAttribute("aria-pressed"),
      "true",
    );
    await click("Unsave " + item.name);

    for (const detail of details) assert.ok(card.textContent.includes(detail));

    const thumbnail = card.querySelector(".ui-catalog-thumbnail");
    const image = thumbnail.querySelector("img");

    if (kind === "service") {
      assert.match(image.getAttribute("src"), /\/photos\/photo\.jpg$/);
      image.dispatchEvent(new window.Event("error"));
      assert.equal(image.hidden, true);
    } else {
      assert.ok(!image);
    }

    assert.ok(thumbnail.querySelector(".ui-catalog-thumbnail-brand"));

    trigger.focus();
    assert.ok(document.activeElement === trigger);
    await click(`Open ${item.name}`);

    const preview = document.querySelector(
      `dialog[aria-label="${kind === "package" ? "Package" : "Service"} preview"]`,
    );
    assert.ok(preview?.open);
    assert.ok(preview.textContent.includes(item.name));
    assert.ok(requests.some((url) => url.endsWith(`/${kind}s/${item.id}`)));

    if (dismiss === "cancel") {
      await act(async () =>
        preview.dispatchEvent(new window.Event("cancel", { cancelable: true })),
      );
    } else {
      await click(`Close ${kind} preview`);
    }

    assert.equal(preview.isConnected, false);
    assert.ok(document.activeElement === trigger);
  });
}

test("shared overview keeps its separate preview action and forwards its button", async () => {
  let opened;
  await render(PublicCatalog, {
    kind: "services",
    mode: "overview",
    onOpenDetail: (...args) => {
      opened = args;
    },
  });

  const trigger = container.querySelector(".ui-listing-card-actions button");
  assert.match(trigger.textContent, /View service/);
  assert.ok(!container.querySelector(".customer-catalog-offers"));
  await act(async () => trigger.click());
  assert.equal(opened.length, 2);
  assert.deepEqual(opened[0], { entity: "service", id: service.id });
  assert.ok(opened[1] === trigger);
});

async function choosePhoto(file) {
  const picker = document.querySelector('input[aria-label="Choose photos"]');
  assert.ok(picker);
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: file ? [file] : [],
  });
  await act(async () =>
    picker.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await flush();
}

const thumbnailFile = new File(["photo"], "card.png", { type: "image/png" });

const uploadedImage = (id = crypto.randomUUID()) => ({
  id,
  kind: "image",
  source: "upload",
  url: "/v1/catalog-media/" + id,
});

const tab = async (name) => {
  const target = [...document.querySelectorAll('[role="tab"]')].find((node) =>
    node.textContent.startsWith(name),
  );

  assert.ok(target, `Missing tab ${name}`);
  await act(async () => target.click());
};

const errorText = () => document.querySelector(".pe-error")?.textContent ?? "";

const V1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const includedTerms = {
  pricingMode: "base_excess",
  rateUnit: null,
  basePriceMinor: 2500000,
  includedPax: 50,
  includedMinutes: 300,
  extraPaxRateMinor: 10000,
  extraHourRateMinor: 20000,
};

const rateTerms = {
  pricingMode: "rate",
  rateUnit: "pax",
  basePriceMinor: 30000,
  includedPax: null,
  includedMinutes: null,
  extraPaxRateMinor: null,
  extraHourRateMinor: null,
};

const serviceOption = (item, standalone = includedTerms, version = V1) => ({
  id: item.id,
  name: item.name,
  serviceVersionId: version,
  standalone,
});

const checkedRow = {
  addPriceMinor: 0,
  serviceId: service.id,
  serviceVersionId: V1,
  useStandaloneConfig: true,
  pricingMode: null,
  rateUnit: null,
  basePriceMinor: null,
  includedPax: null,
  includedMinutes: null,
  allowExtraGuests: false,
  extraPaxRateMinor: null,
  allowExtraHours: false,
  extraHourRateMinor: null,
  sortOrder: 0,
};

const ownRow = {
  ...checkedRow,
  useStandaloneConfig: false,
  pricingMode: "base_excess",
  basePriceMinor: 0,
  includedPax: 50,
  includedMinutes: 300,
  allowExtraGuests: true,
  extraPaxRateMinor: 8000,
  allowExtraHours: true,
  extraHourRateMinor: 20000,
};

/** A saved included service as organizer responses return it. */
const savedService = (row, latest = null) => ({
  ...row,
  name: service.name,
  slug: service.slug,
  imageUrl: null,
  standalone: includedTerms,
  versionNumber: 1,
  latest,
});

const newer = (changes) => ({
  serviceVersionId: V2,
  versionNumber: 2,
  standalone: { ...includedTerms, ...changes },
});

/** Opens the Inclusions tab and collects what each save sends. */
async function editServices({ services = [], references, custom = false }) {
  const saves = [];

  const save = async (content) => void saves.push(content.services);

  await render(PackageEditor, {
    initial: { ...packageItem, gallery: [], services },
    references: {
      services: references ?? [serviceOption(service)],
      venues: [],
    },
    onClose: () => {},
    onSaved: () => {},
    ...(custom ? { saveCustom: save } : { onSave: save }),
  });
  await tab("Inclusions");

  return saves;
}

const pickService = async (index = 0) => {
  const options = document.querySelectorAll(
    '[aria-label="Services"] input[type="checkbox"]',
  );
  await act(async () => options[index].click());
};

const toggle = async (label) => {
  await act(async () => input(label).click());
};

const standalone = "Use service’s standalone configuration";

const hasField = (label) =>
  [...document.querySelectorAll("label")].some((node) =>
    node.textContent.includes(label),
  );

const fieldError = (label) => {
  const id = input(label).getAttribute("aria-describedby");

  return (id ?? "")
    .split(" ")
    .map((part) => document.getElementById(part)?.textContent ?? "")
    .join(" ");
};

test("private package setup dismisses on Escape and restores its opener", async () => {
  let closed = false;
  function Harness() {
    const [open, setOpen] = useState(false);

    return createElement(
      "div",
      null,
      createElement("button", { onClick: () => setOpen(true) }, "Open setup"),
      open &&
        createElement(PackageEditor, {
          initial: null,
          onClose: () => {
            closed = true;
            setOpen(false);
          },
          onSaved: () => {},
          saveCustom: async () => {},
        }),
    );
  }
  await render(Harness);
  button("Open setup").focus();
  await click("Open setup");
  const modal = document.querySelector("dialog");
  assert.ok(modal?.open);
  await act(async () =>
    modal.dispatchEvent(new window.Event("cancel", { cancelable: true })),
  );
  await flush();
  assert.ok(closed);
  assert.ok(document.activeElement === button("Open setup"));
});

test("new package needs a photo, holds details through a failed upload, and cancel deletes the upload", async () => {
  let closed = false;
  await render(PackageEditor, {
    initial: null,
    onClose: () => {
      closed = true;
    },
    onSave: () => assert.fail(),
    onSaved: () => assert.fail(),
  });
  await change("Package name", "Garden wedding");
  await change("Base price", "65000");
  await click("Save changes");
  assert.match(errorText(), /at least one photo/);
  let complete;
  uploadThumbnail = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  await choosePhoto(thumbnailFile);
  assert.equal(button("Save changes").disabled, true);
  await act(async () => complete(json({ error: "failed" }, 502)));
  await flush();
  assert.match(document.body.textContent, /Photo upload failed/);
  assert.equal(input("Package name").value, "Garden wedding");
  const image = uploadedImage();
  uploadThumbnail = () => json(image);
  await choosePhoto(thumbnailFile);
  assert.ok(button("Photo 1: Garden wedding photo 1 (cover)"));
  await click("Cancel");
  assert.ok(closed);
  assert.ok(
    requests.some((url) => url.endsWith("/admin/catalog-media/" + image.id)),
  );
});

test("package saves contents, add-ons and the chosen cover, sending only structured fields", async () => {
  const saves = [];
  const first = uploadedImage();
  const second = uploadedImage();
  await render(PackageEditor, {
    initial: { ...packageItem, gallery: [] },
    references: {
      services: [serviceOption(service)],
      venues: [{ id: "venue-1", name: "Garden hall", maxGuests: 120 }],
    },
    onClose: () => {},
    onSaved: () => {},
    onSave: async (content, id) => {
      saves.push({ content, id });

      if (saves.length === 1) throw new Error("Retry save");
    },
  });
  await change("Duration", "4");
  await change("Required down payment", "2000");
  uploadThumbnail = () => json(first);
  await choosePhoto(thumbnailFile);
  uploadThumbnail = () => json(second);
  await choosePhoto(thumbnailFile);
  await click("Photo 2: Celebration photo 2");
  await click("Set as cover");
  await tab("Inclusions");

  const venueOptions = () =>
    document.querySelectorAll('[aria-label="Venues"] input[type="checkbox"]');

  assert.equal(venueOptions()[0].checked, false);
  await act(async () => venueOptions()[0].click());

  const servicePick = () =>
    document.querySelector('[aria-label="Services"] input[type="checkbox"]');

  await act(async () => servicePick().click());
  assert.equal(servicePick().checked, true);
  await act(async () => servicePick().click());
  assert.equal(servicePick().checked, false);
  await act(async () => servicePick().click());
  await click("Add item");
  await change("Item", "Banquet chairs");
  await click("Add note");
  await change("Note", "Includes a toast.");
  assert.match(
    document.querySelector('[role="tab"][aria-selected="true"]').textContent,
    /3/,
  );
  await tab("Exclusions");
  await click("Add exclusion");
  await change("Exclusion 1", "Corkage");
  await tab("Add-ons");
  await click("Add add-on");
  await change("Add-on", "Extra guest");
  await change("Price", "850");
  await click("Save changes");
  assert.match(errorText(), /Retry save/);
  await click("Save changes");
  assert.deepEqual(saves[0], saves[1]);
  const { content, id } = saves[1];
  assert.equal(id, second.id);
  assert.deepEqual(content.galleryMediaIds, [first.id, second.id]);
  assert.equal(content.durationMinutes, 240);
  assert.deepEqual(content.venueIds, ["venue-1"]);
  assert.equal(content.venueId, "venue-1");
  assert.equal(content.venueIsOptional, false);
  assert.equal(content.defaultDownPaymentMinor, 200000);
  assert.deepEqual(
    content.contents.inclusions.map(({ type }) => type),
    ["item", "note"],
  );
  assert.equal(content.services[0].serviceId, service.id);
  assert.deepEqual(content.contents.exclusions, ["Corkage"]);
  assert.equal(content.addons[0].priceMinor, 85000);
  assert.equal(content.addons[0].unit, "guest");
  assert.equal("sections" in content, false);
  assert.ok(!requests.some((url) => url.endsWith("/" + first.id)));
});

test("combined pricing requires all fields and survives reopening", async () => {
  let saved;
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async (form) => {
      saved = form;
    },
  });
  await change("Service name", "Photo booth");
  await change("Description", "Coverage");
  await change("Pricing type", "both");
  await change("Base price", "15000");
  await click("Save changes");
  assert.ok(!saved);
  assert.match(document.body.textContent, /Enter included guests/);
  assert.match(document.body.textContent, /Enter included time/);
  await tab("Add-ons");
  assert.match(document.body.textContent, /Enter the extra guest rate/);
  assert.match(document.body.textContent, /Enter the extra hour rate/);
  await change("Included pax", "50");
  await change("Included time", "3");
  await change("Excess rate per guest", "100");
  await change("Excess rate per hour", "1000");
  await tab("Overview");
  uploadThumbnail = () => json(uploadedImage());
  await choosePhoto(thumbnailFile);
  await click("Save changes");
  assert.equal(saved.basePriceMinor, 1500000);
  assert.equal(saved.includedPax, 50);
  assert.equal(saved.includedMinutes, 180);
  assert.equal(saved.extraPaxRateMinor, 10000);
  assert.equal(saved.extraHourRateMinor, 100000);
  assert.equal("pricingChoice" in saved, false);
  await act(async () => root.unmount());
  container.remove();
  root = null;
  await render(ServiceEditor, {
    initial: { ...service, ...saved },
    onClose: () => {},
    onSaved: () => {},
    onSave: async () => {},
  });
  assert.equal(input("Pricing type").value, "both");
  assert.equal(hasField("Included pax"), false);
  await tab("Add-ons");
  assert.equal(input("Included pax").value, "50");
  assert.equal(input("Included time").value, "3");
});

test("service estimate adds guest and hour charges", async () => {
  const { ServiceDetail } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  await render(ServiceDetail, {
    preview: true,
    item: {
      ...service,
      name: "Photo booth",
      basePriceMinor: 1500000,
      includedPax: 50,
      includedMinutes: 180,
      extraPaxRateMinor: 10000,
      extraHourRateMinor: 100000,
    },
  });

  for (let i = 0; i < 10; i++) await click("Increase Service guests");

  for (let i = 0; i < 4; i++) await click("Increase Hours");

  assert.match(document.body.textContent, /₱18,000/);
  assert.match(document.body.textContent, /10 extra guests/);
  assert.match(document.body.textContent, /2 extra hours/);
});

test("package editor permits rate-only services and rejects duplicate add-ons", async () => {
  let saved = false;
  await render(PackageEditor, {
    initial: { ...packageItem, gallery: [] },
    references: {
      services: [serviceOption(service), serviceOption(second, rateTerms)],
      venues: [],
    },
    onClose: () => {},
    onSaved: () => {},
    onSave: async () => {
      saved = true;
    },
  });
  assert.ok(input("Guests included"));
  await tab("Inclusions");
  const choices = document.querySelectorAll(
    '[aria-label="Services"] input[type="checkbox"]',
  );
  assert.equal(choices[1].disabled, false);
  assert.doesNotMatch(document.body.textContent, /Needs a base price/);
  await act(async () => choices[1].click());
  assert.ok(input("Let customers add guests").checked);
  assert.equal(input("Excess rate per guest").value, "300");
  await change("Included pax", "50");
  await tab("Add-ons");
  await click("Add add-on");
  await click("Add add-on");
  assert.match(
    document.body.textContent,
    /Only one per-guest add-on is allowed/,
  );
  await click("Save changes");
  assert.equal(saved, false);
});

test("package editor reorders services and saves their sort order", async () => {
  let saved;
  await render(PackageEditor, {
    initial: { ...packageItem, gallery: [] },
    references: {
      services: [serviceOption(service), serviceOption(second)],
      venues: [],
    },
    onClose: () => {},
    onSaved: () => {},
    onSave: async (value) => {
      saved = value;
    },
  });
  await tab("Inclusions");
  const choices = document.querySelectorAll('[aria-label="Services"] input');
  await act(async () => choices[0].click());
  await act(async () => choices[1].click());
  await click("Move Music up");
  assert.equal(button("Selected (2)").getAttribute("aria-pressed"), "true");
  assert.equal(
    document
      .querySelector('[aria-label="Services"] input')
      .getAttribute("aria-label"),
    "Music",
  );
  await click("Save changes");
  assert.deepEqual(
    saved.services.map(({ serviceId, sortOrder }) => [serviceId, sortOrder]),
    [
      [second.id, 0],
      [service.id, 1],
    ],
  );
});

test("a new service follows its latest version, and own settings start from it", async () => {
  const saves = await editServices({});
  await pickService();
  assert.equal(input(standalone).checked, true);
  assert.match(document.body.textContent, /₱25,000.*Includes 50 guests/);
  assert.equal(hasField("Included pax"), false);
  await click("Save changes");
  assert.deepEqual(saves[0], [checkedRow]);

  await toggle(standalone);
  assert.equal(hasField("Base price"), false);
  assert.equal(input("Excess rate per guest").value, "100");
  await click("Save changes");
  assert.deepEqual(saves[1], [{ ...ownRow, extraPaxRateMinor: 10000 }]);
});

test("own settings start from the pinned version, not the newest", async () => {
  await editServices({
    services: [savedService(checkedRow, newer({ extraPaxRateMinor: 12000 }))],
    references: [
      serviceOption(
        service,
        { ...includedTerms, extraPaxRateMinor: 12000 },
        V2,
      ),
    ],
  });
  await toggle(standalone);
  assert.equal(input("Excess rate per guest").value, "100");
});

test("a blank own rate blocks the save, and its switch hides it", async () => {
  const saves = await editServices({ services: [savedService(ownRow)] });
  await change("Excess rate per guest", "");
  await tab("Overview");
  await click("Save changes");
  assert.equal(saves.length, 0);
  assert.match(errorText(), /Check the highlighted service settings/);
  assert.match(
    fieldError("Excess rate per guest"),
    /Enter the extra guest rate/,
  );

  await toggle("Let customers add guests");
  assert.equal(hasField("Excess rate per guest"), false);
  await click("Save changes");
  assert.deepEqual(saves, [
    [{ ...ownRow, allowExtraGuests: false, extraPaxRateMinor: null }],
  ]);
});

test("an unfinished pricing type survives a tab switch", async () => {
  await editServices({ services: [savedService(ownRow)] });
  await change("Pricing type", "hour");
  await toggle("Let customers add hours");
  await change("Included time", "");
  await tab("Overview");
  await tab("Inclusions");
  assert.equal(input("Pricing type").value, "hour");
});

test("Discard restores the saved pricing type and clears field errors", async () => {
  await editServices({
    services: [
      savedService({
        ...ownRow,
        includedMinutes: null,
        allowExtraHours: false,
        extraHourRateMinor: null,
      }),
    ],
  });
  await change("Pricing type", "both");
  await change("Excess rate per guest", "");
  await click("Save changes");
  assert.match(fieldError("Excess rate per guest"), /Enter the extra guest/);
  await click("Discard");
  assert.equal(input("Pricing type").value, "pax");
  assert.equal(fieldError("Excess rate per guest"), "");
});

test("own pricing by guests and hours saves every value", async () => {
  const saves = await editServices({
    services: [savedService(checkedRow)],
    custom: true,
  });
  await toggle(standalone);
  assert.ok(input("How to charge").disabled);
  assert.equal(hasField("Base price"), false);
  await change("Pricing type", "pax");
  assert.equal(input("How to charge").value, "base_excess");
  assert.equal(hasField("Let customers add hours"), false);
  await change("Pricing type", "both");
  assert.equal(hasField("Base price"), false);
  await change("Included pax", "50");
  await change("Excess rate per guest", "500");
  await change("Included time", "5");
  await change("Excess rate per hour", "10000");
  await click("Save private package");
  assert.deepEqual(saves, [
    [{ ...ownRow, extraPaxRateMinor: 50000, extraHourRateMinor: 1000000 }],
  ]);
});

test("a Rate only service needs its own settings", async () => {
  const saves = await editServices({
    references: [serviceOption(service, rateTerms)],
  });
  await pickService();
  assert.equal(input(standalone).checked, false);
  assert.equal(input(standalone).disabled, true);
  assert.match(document.body.textContent, /Rate only, so it needs its own/);
  assert.equal(input("Excess rate per guest").value, "300");
  await click("Save changes");
  assert.equal(saves.length, 0);
  assert.match(fieldError("Included pax"), /Enter the included guests/);
  await change("Included pax", "50");
  await click("Save changes");
  assert.deepEqual(saves, [
    [
      {
        ...checkedRow,
        useStandaloneConfig: false,
        pricingMode: "base_excess",
        basePriceMinor: 0,
        extraPaxRateMinor: 30000,
        includedPax: 50,
        allowExtraGuests: true,
      },
    ],
  ]);
});

test("a newer service version applies only after Update and save", async () => {
  const latest = newer({ extraPaxRateMinor: 12000 });
  const saves = await editServices({
    services: [savedService(checkedRow, latest)],
    references: [serviceOption(service, latest.standalone, V2)],
  });
  assert.match(document.body.textContent, /Now on v1:.*₱100.00 \/ extra guest/);
  assert.match(document.body.textContent, /Latest v2:.*₱120.00 \/ extra guest/);
  await click("Save changes");
  assert.deepEqual(saves[0], [checkedRow]);

  await click("Update to v2");
  assert.equal(saves.length, 1);
  assert.doesNotMatch(document.body.textContent, /Update to v2|₱100/);
  await click("Save changes");
  assert.deepEqual(saves[1], [{ ...checkedRow, serviceVersionId: V2 }]);
});

test("updating own settings moves the version and keeps the settings", async () => {
  const saves = await editServices({
    services: [savedService(ownRow, newer({ extraPaxRateMinor: 12000 }))],
  });
  await click("Save changes");
  await click("Update to v2");
  await click("Save changes");
  assert.deepEqual(saves, [[ownRow], [{ ...ownRow, serviceVersionId: V2 }]]);
});

test("updating to a Rate only version asks for own settings first", async () => {
  const saves = await editServices({
    services: [savedService(checkedRow, newer(rateTerms))],
    references: [serviceOption(service, rateTerms, V2)],
  });
  await click("Update to v2");
  assert.equal(input(standalone).disabled, true);
  await click("Save changes");
  assert.equal(saves.length, 0);
  await change("Included pax", "50");
  await click("Save changes");
  assert.equal(saves[0][0].serviceVersionId, V2);
  assert.equal(saves[0][0].basePriceMinor, 0);
  assert.equal(saves[0][0].extraPaxRateMinor, 30000);
  assert.equal(saves[0][0].includedPax, 50);
});

test("an included service missing from the list keeps its name and settings", async () => {
  const saves = await editServices({
    services: [savedService(ownRow)],
    references: [serviceOption(second)],
  });
  assert.match(
    document.querySelector(".pes-service-row h4").textContent,
    /Photography/,
  );
  await click("Save changes");
  assert.deepEqual(saves, [[ownRow]]);
});

test("every pricing choice leaves a row the server accepts", async () => {
  const { applyPricing, pricingTypeOf } = await server.ssrLoadModule(
    "/src/lib/utils/catalog/package-service-settings.ts",
  );
  const { validatePackageServiceTerms } = await server.ssrLoadModule(
    "@event-management/contracts/catalog-service-terms",
  );
  const types = ["pax", "hour", "both"];

  for (const previous of types)
    for (const next of types)
      for (const mode of ["rate", "base_excess"]) {
        if (next === "both" && mode === "rate") continue;

        const draft = (type, charge) => ({
          pricingMode: type === "fixed" ? "fixed" : charge,
          pricingChoice: type,
          rateUnit: type === "pax" || type === "hour" ? type : null,
          basePriceMinor: 1000,
          includedPax: 50,
          includedMinutes: 300,
          extraPaxRateMinor: 100,
          extraHourRateMinor: 200,
        });

        const start = applyPricing(
          ownRow,
          "both",
          draft(previous, "base_excess"),
        );
        const { row, type } = applyPricing(
          start.row,
          start.type,
          draft(next, mode),
        );
        const label = `${previous} -> ${next} ${mode}`;
        assert.equal(row.pricingMode, "base_excess");
        assert.equal(type, next, label);
        assert.equal(pricingTypeOf(row, type), next, label);
        assert.deepEqual(
          validatePackageServiceTerms(includedTerms, row),
          [],
          label,
        );
        assert.equal(
          row.allowExtraGuests,
          next === "pax" || next === "both",
          label,
        );
        assert.equal(
          row.allowExtraHours,
          next === "hour" || next === "both",
          label,
        );
      }

  // Editing an amount must not turn a switch back on.
  const off = { ...ownRow, allowExtraGuests: false, extraPaxRateMinor: null };
  const edited = applyPricing(off, "both", {
    ...includedTerms,
    pricingChoice: "both",
    includedPax: 60,
  });
  assert.deepEqual(edited.row, {
    ...off,
    includedPax: 60,
    extraPaxRateMinor: null,
  });
});

test("venue capacity prevents saving an incompatible package", async () => {
  let saved = false;
  await render(PackageEditor, {
    initial: {
      ...packageItem,
      durationMinutes: 240,
      venueId: "venue-1",
      gallery: [],
    },
    references: {
      services: [],
      venues: [
        { id: "venue-1", name: "Hall", maxGuests: 80, includedMinutes: 120 },
      ],
    },
    onClose: () => {},
    onSaved: () => {},
    onSave: async () => {
      saved = true;
    },
  });
  await tab("Inclusions");
  assert.match(document.body.textContent, /Capacity 80/);
  await click("Save changes");
  assert.equal(saved, false);
  assert.match(document.body.textContent, /each must fit/);
});

test("package server errors appear beside the included guest field", async () => {
  const { request } = await server.ssrLoadModule("/src/lib/http/request.ts");
  const previous = globalThis.fetch;
  globalThis.fetch = async () =>
    json(
      {
        error: "Invalid service",
        fieldErrors: {
          [`services.${service.id}.includedPax`]: "Above the service maximum",
        },
      },
      400,
    );

  try {
    await render(PackageEditor, {
      initial: { ...packageItem, gallery: [] },
      references: {
        services: [serviceOption(service)],
        venues: [],
      },
      onClose: () => {},
      onSaved: () => {},
      onSave: () => request("/test", {}),
    });
    await tab("Inclusions");
    await act(async () =>
      document.querySelector('[aria-label="Services"] input').click(),
    );
    await toggle(standalone);
    assert.equal(input("Let customers add guests").checked, true);
    await click("Save changes");
    assert.match(fieldError("Included pax"), /Above the service maximum/);
    await change("Included pax", "60");
    assert.doesNotMatch(
      fieldError("Included pax"),
      /Above the service maximum/,
    );
  } finally {
    globalThis.fetch = previous;
  }
});

test("fixed service saves a maximum below hidden included values", async () => {
  let saved;
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async (form, id) => {
      saved = { form, id };
    },
  });
  await change("Service name", "Coverage");
  await change("Description", "Full day");
  await change("Base price", "5000");
  await tab("Add-ons");
  await change("Included pax", "50");
  await change("Excess rate per guest", "100");
  await tab("Overview");
  await change("Pricing type", "fixed");
  assert.doesNotMatch(
    document.body.textContent,
    /Minimum pax|Maximum pax|Maximum time/,
  );
  const image = uploadedImage();
  uploadThumbnail = () => json(image);
  await choosePhoto(thumbnailFile);
  await click("Save changes");
  assert.equal(errorText(), "");
  assert.equal(saved.id, image.id);
  assert.equal(saved.form.pricingMode, "fixed");
  assert.equal(saved.form.rateUnit, null);
  assert.equal("maximumPax" in saved.form, false);
  assert.equal(saved.form.includedPax, 50);
  assert.deepEqual(saved.form.galleryMediaIds, [image.id]);
  assert.equal("sections" in saved.form, false);
});

test("per-pax rate service saves its rate unit and availability, without limits", async () => {
  let saved;
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async (form) => {
      saved = form;
    },
  });
  await change("Service name", "Grazing table");
  await change("Description", "Snacks");
  await change("Pricing type", "pax");
  await change("How to charge", "rate");
  await change("Rate per pax", "650");
  assert.doesNotMatch(
    document.body.textContent,
    /Minimum pax|Maximum pax|Maximum time/,
  );
  await change("Available quantity", "3");
  await change("Teams or units", "Teams");
  uploadThumbnail = () => json(uploadedImage());
  await choosePhoto(thumbnailFile);
  await click("Save changes");
  assert.equal(saved.pricingMode, "rate");
  assert.equal(saved.rateUnit, "pax");
  assert.equal(saved.basePriceMinor, 65000);
  assert.equal("minimumPax" in saved, false);
  assert.equal("maximumPax" in saved, false);
  assert.equal("maximumMinutes" in saved, false);
  assert.equal(saved.availableUnit, "Teams");
});

test("included values require excess rates only for base-plus-excess pricing", async () => {
  const { serviceTermsFieldErrors, validateServiceTerms } =
    await server.ssrLoadModule("/src/lib/utils/catalog/service-terms.ts");
  const included = {
    basePriceMinor: 100000,
    includedPax: 50,
    includedMinutes: 240,
  };

  assert.equal(
    validateServiceTerms({ ...included, pricingMode: "fixed" }),
    undefined,
  );
  assert.equal(
    validateServiceTerms({
      ...included,
      pricingMode: "rate",
      rateUnit: "pax",
    }),
    undefined,
  );
  assert.deepEqual(
    Object.keys(
      serviceTermsFieldErrors({
        ...included,
        pricingChoice: "both",
        pricingMode: "base_excess",
      }),
    ),
    ["extraPaxRateMinor", "extraHourRateMinor"],
  );
});

test("rate pricing needs a unit", async () => {
  const { serviceTerms, validateServiceTerms } = await server.ssrLoadModule(
    "/src/lib/utils/catalog/service-terms.ts",
  );
  const rate = { pricingMode: "rate", basePriceMinor: 65000 };

  assert.equal(serviceTerms({ ...rate, rateUnit: "hour" }).pricingMode, "rate");
  assert.ok(validateServiceTerms(rate));
  assert.equal(validateServiceTerms({ ...rate, rateUnit: "pax" }), undefined);
});

test("a missing excess rate shows one message beside the field", async () => {
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async () => {},
  });
  await change("Service name", "Coverage");
  await change("Description", "Full day");
  await change("Base price", "5000");
  await tab("Add-ons");
  await change("Included pax", "50");
  const field = input("Excess rate per guest");
  const describedBy = field.getAttribute("aria-describedby") ?? "";

  const messages = describedBy
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

  assert.equal(messages.match(/enter a rate/g)?.length, 1);
});

test("service estimate takes any guest count and bills a rate per guest", async () => {
  const { ServiceDetail } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  await render(ServiceDetail, {
    item: {
      name: "Catering",
      description: "Buffet",
      pricingMode: "rate",
      rateUnit: "pax",
      basePriceMinor: 30000,
    },
  });

  const enterGuests = async (value) => {
    await change("Service guests", value);
    await act(async () => {
      input("Service guests").dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
  };

  await enterGuests("5");
  assert.match(document.body.textContent, /5 guests × ₱300/);
  assert.match(document.body.textContent, /₱1,500/);
  await enterGuests("1000");
  assert.match(document.body.textContent, /1000 guests × ₱300/);
  assert.match(document.body.textContent, /₱300,000/);
});

test("removing every photo of a private package saves an explicit null cover", async () => {
  const saves = [];
  await render(PackageEditor, {
    initial: { ...packageItem, imageUrl: "https://example.test/missing.png" },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async (content, id) => {
      saves.push([content.galleryMediaIds, id]);
    },
  });
  await click("Photo 1: Celebration photo 1 (cover)");
  await click("Remove");
  await click("Save private package");
  assert.deepEqual(saves, [[undefined, null]]);
});

test("blank editor name keeps the editor open with its name field focused", async () => {
  await render(PackageEditor, {
    initial: { ...packageItem, name: "" },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });
  await click("Save private package");
  assert.match(errorText(), /Enter a package name/);
  assert.ok(document.activeElement.hasAttribute("data-editor-name"));
  assert.ok(!document.querySelector("dialog.modal-backdrop"));
});

test("canceling during a venue upload discards its late result in the same organizer", async (t) => {
  const image = uploadedImage();
  const calls = [];
  let complete;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([
      new URL(url).pathname,
      init.method,
      init.headers["X-Organizer-Slug"],
    ]);

    if (init.method === "POST")
      return new Promise((resolve) => {
        complete = resolve;
      });

    return new Response(null, { status: 204 });
  });
  await render(VenueEditor, {
    organizerSlug: "garden",
    onClose: () => {},
    onSaved: () => assert.fail(),
  });
  await choosePhoto(thumbnailFile);
  await click("Cancel");
  await act(async () => complete(json(image, 201)));
  assert.deepEqual(calls, [
    ["/v1/admin/catalog-media", "POST", "garden"],
    ["/v1/admin/catalog-media/" + image.id, "DELETE", "garden"],
  ]);
});

test("venue uploads and saves in organizer scope", async (t) => {
  const image = uploadedImage();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([
      new URL(url).pathname,
      init.method,
      init.headers["X-Organizer-Slug"],
    ]);

    if (url.endsWith("/admin/catalog-media")) return json(image, 201);

    const draft = JSON.parse(init.body);
    assert.equal(draft.thumbnailMediaId, image.id);
    assert.equal(draft.location, "Cavite");
    assert.equal(draft.fixedPricePesos, 12500);
    assert.equal("sections" in draft, false);
    assert.deepEqual(draft.galleryMediaIds, [image.id]);
    assert.deepEqual(draft.houseRules, [
      { title: "Curfew", rule: "Music ends at 10 PM" },
    ]);

    return json(draft, 201);
  });
  let saved = false;
  await render(VenueEditor, {
    organizerSlug: "garden",
    onClose: () => {},
    onSaved: () => {
      saved = true;
    },
  });
  await change("Venue name", "Garden");
  await change("Description", "Reception space");
  await change("Address", "Cavite");
  await change("Venue rate", "12500");
  await change("Guest capacity", "100");
  await choosePhoto(thumbnailFile);
  await click("Add rule");
  await change("Title", "Curfew");
  await change("Rule", "Music ends at 10 PM");
  await click("Save changes");
  assert.equal(saved, true);
  assert.deepEqual(calls, [
    ["/v1/admin/catalog-media", "POST", "garden"],
    ["/v1/admin/venues", "POST", "garden"],
  ]);
});

const locationVenue = {
  id: "old-hall",
  name: "Garden",
  maxGuests: 150,
  description: "Reception space",
  location: "Cavite",
  locationPin: { latitude: 14.11, longitude: 120.96 },
  publishedAt: "2026-06-10T00:00:00.000Z",
  updatedAt: "2026-06-10T00:00:00.000Z",
};

test("an estimated venue pin needs confirmation, survives failed saves and can be discarded", async (t) => {
  const estimated = { latitude: 10.3, longitude: 123.9 };
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers["X-Organizer-Slug"], "garden");

    if (url.endsWith("/admin/venues/lookup")) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { address: "Cebu" });

      return json({ pin: estimated });
    }

    writes.push(JSON.parse(init.body));

    return json({ error: "Stale save" }, 409);
  });
  await render(VenueEditor, {
    organizerSlug: "garden",
    venue: locationVenue,
    onClose: () => {},
    onSaved: () => assert.fail(),
  });

  const preview = () => document.querySelector("[data-map]")?.textContent;

  assert.equal(preview(), JSON.stringify(locationVenue.locationPin));
  await change("Address", "Cebu");
  assert.equal(preview(), undefined);
  await click("Find on map");
  assert.match(container.textContent, /Estimated pin/);
  assert.equal(preview(), undefined);
  assert.equal(button("Save changes").disabled, true);
  assert.equal(writes.length, 0);
  await click("Confirm location");
  assert.equal(preview(), JSON.stringify(estimated));
  await click("Save changes");
  assert.match(errorText(), /Stale save/);
  assert.equal(writes[0].locationConfirmed, true);
  assert.deepEqual(writes[0].locationPin, estimated);
  assert.equal(writes[0].location, "Cebu");
  assert.equal("picking" in writes[0], false);
  await click("Discard");
  assert.equal(input("Address").value, "Cavite");
  assert.equal(preview(), JSON.stringify(locationVenue.locationPin));
  await click("Edit pin");
  await click("Drop test pin");
  await click("Cancel pin");
  assert.equal(preview(), JSON.stringify(locationVenue.locationPin));
});

test("failed venue lookup has no default pin and a retry cannot replace manual placement", async (t) => {
  let attempts = 0,
    finish;
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!url.endsWith("/lookup")) {
      writes.push(JSON.parse(init.body));

      return json({});
    }

    attempts++;

    if (attempts === 1) return json({ pin: null });

    if (attempts === 2) return json({ error: "Unavailable" }, 503);

    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  await render(VenueEditor, {
    organizerSlug: "garden",
    venue: locationVenue,
    onClose: () => {},
    onSaved: () => {},
  });
  await change("Address", "");
  assert.equal(button("Find on map").disabled, true);
  await change("Address", "Davao City");
  await click("Find on map");
  assert.match(container.textContent, /No match found/);
  assert.equal(button("Confirm location").disabled, true);
  await click("Try again");
  assert.match(container.textContent, /lookup is unavailable/);
  await click("Try again");
  await click("Drop test pin");
  await act(async () => finish(json({ pin: locationVenue.locationPin })));
  await click("Confirm location");
  await click("Save changes");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].locationPin, { latitude: 7, longitude: 125 });
  assert.equal(writes[0].location, "Davao City");
  await change("Address", "Different entrance");
  await click("Save changes");
  assert.equal(writes.length, 1);
  assert.match(errorText(), /confirm the location/);
});

test("an organizer listing edits details in the studio editor and persists in this browser", async () => {
  const { DemoOrganizerCatalog } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/catalog/DemoOrganizerCatalog.tsx",
  );
  const { getDemoListings } = await server.ssrLoadModule(
    "/src/demo/salikha/catalog.ts",
  );
  const { getDemoOrganizers, subscribeDemoOrganizers } =
    await server.ssrLoadModule("/src/lib/services/salikha/organizers.ts");
  window.localStorage.clear();

  const organizer = getDemoOrganizers().find(
    ({ id }) => id === "styled-by-amac",
  );

  const listing = getDemoListings(organizer, "packages")[0];

  function Harness() {
    const organizers = useSyncExternalStore(
      subscribeDemoOrganizers,
      getDemoOrganizers,
    );

    return createElement(DemoOrganizerCatalog, {
      organizer: organizers.find(({ id }) => id === organizer.id),
    });
  }

  try {
    await render(Harness);
    assert.ok(
      [...document.querySelectorAll("[data-catalog-thumbnail-image]")].some(
        (image) => image.getAttribute("src") === listing.image,
      ),
    );
    await click(`Edit ${listing.title}`);

    const editor = document.querySelector(
      'dialog[aria-label="Listing editor"]',
    );

    assert.ok(editor?.open);
    assert.ok(editor.textContent.includes(listing.title));
    assert.ok(!document.querySelector("dialog.pe-overlay input[type=file]"));

    await change("Description", "Updated studio description.");
    await change("Sample price", "From ₱99,000");
    await click("Save listing");

    const updated = getDemoListings(
      getDemoOrganizers().find(({ id }) => id === organizer.id),
      "packages",
    ).find(({ slug }) => slug === listing.slug);

    assert.equal(updated.description, "Updated studio description.");
    assert.equal(updated.summary, "From ₱99,000");
    assert.equal(updated.image, listing.image);
    assert.deepEqual(requests, []);

    await click(`Edit ${updated.title}`);
    assert.equal(input("Description").value, "Updated studio description.");
    assert.equal(input("Sample price").value, "From ₱99,000");
  } finally {
    window.localStorage.clear();
  }
});

const organizer = {
  id: "99999999-9999-4999-8999-999999999999",
  slug: "test-events",
  name: "Test Events",
};

const inquiryId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const legacyConversation = {
  id: "77777777-7777-4777-8777-777777777777",
  customerId: "88888888-8888-4888-8888-888888888888",
  customerName: "Test Customer",
  organizerName: organizer.name,
  bookingRequestId: null,
  lastMessage: null,
  unreadCount: 0,
  updatedAt: "2026-01-01T00:00:00Z",
};

const conversation = {
  ...legacyConversation,
  organizerId: organizer.id,
  organizerSlug: organizer.slug,
};

async function renderCustomerMessages(t, thread, respond) {
  const { MessagesWorkspace } = await server.ssrLoadModule(
    "/src/components/messages/MessagesWorkspace.tsx",
  );
  const { AuthProvider } = await server.ssrLoadModule(
    "/src/lib/auth/AuthProvider.tsx",
  );
  const { getMyConversationById } = await server.ssrLoadModule(
    "/src/lib/data/messages/conversations.ts",
  );
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url);

    if (path.pathname.endsWith(`/messages/conversations/${thread.id}`))
      return json({ conversation: thread, messages: [], nextCursor: null });

    if (path.pathname.endsWith("/me"))
      return json({ id: thread.customerId, role: "customer" });

    return respond(path, options);
  });
  const { conversation: active, messages } = await getMyConversationById(
    thread.id,
  );
  const submitted = [];
  const empty = { title: "No messages", body: "" };
  await render(() =>
    createElement(
      AuthProvider,
      null,
      createElement(MessagesWorkspace, {
        viewerRole: "customer",
        conversations: [active],
        activeConversation: active,
        activeId: active.id,
        conversationOpen: true,
        messages,
        loading: false,
        error: null,
        listEmpty: empty,
        threadEmpty: empty,
        onBookingSubmitted: (id) => submitted.push(id),
      }),
    ),
  );

  return submitted;
}

test("Messages without organizer metadata cannot start an unscoped inquiry", async (t) => {
  const submitted = await renderCustomerMessages(t, legacyConversation, () =>
    assert.fail("No unscoped catalog or inquiry request expected"),
  );

  assert.ok(
    !container.querySelector('button[aria-label="Create booking request"]'),
  );
  assert.deepEqual(submitted, []);
});

test("Messages keeps the chosen storefront package across searches and submits to the original conversation", async (t) => {
  let catalogLoads = 0;
  const posts = [];
  const venue = {
    id: crypto.randomUUID(),
    name: "Garden Hall",
    maxGuests: 150,
    slug: "garden-hall",
    collection: "venues",
    location: "Cavite",
    description: "Garden",
    gallery: [],
  };

  const submitted = await renderCustomerMessages(
    t,
    conversation,
    ({ pathname }, options) => {
      if (pathname.endsWith(`/organizers/${organizer.id}/inquiries`)) {
        assert.equal(options.method, "POST");
        posts.push(JSON.parse(options.body));

        return json({ inquiryId, conversationId: conversation.id }, 201);
      }

      if (pathname.endsWith(`/catalog/venues/${venue.slug}`))
        return json({
          ...venue,
          venueDetails: {
            locationPin: locationVenue.locationPin,
            setupMinutes: 30,
          },
        });

      if (pathname.endsWith(`/packages/${packageItem.id}`))
        return json(packageItem);

      assert.ok(pathname.endsWith(`/organizers/${organizer.slug}/catalog`));
      catalogLoads++;

      return json({
        organizer,
        items: [
          venue,
          { ...packageItem, collection: "packages" },
          // The search box appears once there are more than four packages.
          ...[1, 2, 3, 4].map((number) => ({
            ...packageItem,
            id: crypto.randomUUID(),
            slug: `other-${number}`,
            name: `Other ${number}`,
            collection: "packages",
          })),
        ],
      });
    },
  );

  await click("Create booking request");
  assert.match(document.querySelector("dialog").textContent, /Test Events/);

  const wedding = [...document.querySelectorAll("label")].find((label) =>
    label.textContent.includes("Wedding"),
  );

  await act(async () => wedding.querySelector("input").click());
  await change("Contact name", "Test Customer");
  await change("Phone number", "09123456789");
  await click("Continue");
  await click("Continue");
  await click("Start date: Choose date");
  await click("Tomorrow");
  await click("9:00 AM");
  await click("Done");
  await click("Continue");

  await change("Expected guests", "100");
  await click("Choose a venue");
  const venueChoice = [...document.querySelectorAll("label")].find((label) =>
    label.textContent.includes("Garden Hall"),
  );
  await act(async () => venueChoice.querySelector("input").click());
  await act(async () =>
    document.querySelector('button[title="View Garden Hall"]').click(),
  );
  await flush();
  const preview = document.querySelector(".wizard-preview-page");
  assert.match(preview.textContent, /Location.*Cavite.*Access & overtime/);
  assert.equal(
    preview.querySelector("[data-map]").textContent,
    JSON.stringify(locationVenue.locationPin),
  );
  await click("Remove venue");
  await click("Choose a package");

  const choice = [...document.querySelectorAll("label")].find((label) =>
    label.textContent.includes(packageItem.name),
  );

  await act(async () => choice.querySelector("input").click());
  await click("Change package");
  await change("Search packages", "no match");
  assert.doesNotMatch(document.body.textContent, /Other 1/);
  assert.equal(catalogLoads, 1);
  assert.match(document.body.textContent, /Celebration/);
  await click("Review request");
  assert.match(document.body.textContent, /Review your booking request/);
  assert.match(document.body.textContent, /Celebration/);
  assert.deepEqual(posts, []);
  assert.deepEqual(submitted, []);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].conversationId, conversation.id);
  assert.equal(posts[0].requestedDays.length, 1);
  assert.match(posts[0].requestedDays[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(posts[0].requestedDays[0].packageId, packageItem.id);
  assert.deepEqual(submitted, [conversation.id]);
});

for (const [name, fields] of [
  ["submitted booking", { bookingRequestId: inquiryId }],
  ["missing customer", { customerId: null }],
]) {
  test(`Messages hides Create booking request in a ${name} conversation`, async (t) => {
    await renderCustomerMessages(t, { ...conversation, ...fields }, () =>
      assert.fail("No booking request expected"),
    );
    assert.equal(
      container.querySelector('[aria-label="Conversation"] h2').textContent,
      conversation.organizerName,
    );
    assert.ok(
      !container.querySelector('button[aria-label="Create booking request"]'),
    );
  });
}

test("both catalog save clients clear the unused rate of an older single-unit service", async () => {
  const { updateService } = await server.ssrLoadModule(
    "/src/lib/data/catalog/services.ts",
  );
  const { updateAdminOrganizerService } = await server.ssrLoadModule(
    "/src/lib/data/catalog/organizer-catalog.ts",
  );
  const bodies = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body));

    return json(service);
  };

  try {
    await updateService(
      service.id,
      {
        ...service,
        pricingMode: "base_excess",
        includedPax: 50,
        extraPaxRateMinor: 10000,
        includedMinutes: null,
        extraHourRateMinor: 20000,
      },
      service.updatedAt,
    );
    await updateAdminOrganizerService(
      "organizer",
      service.id,
      {
        ...service,
        pricingMode: "base_excess",
        includedMinutes: 180,
        extraHourRateMinor: 20000,
        includedPax: null,
        extraPaxRateMinor: 10000,
      },
      service.updatedAt,
    );
  } finally {
    globalThis.fetch = previousFetch;
  }

  assert.deepEqual(
    bodies.map(({ extraPaxRateMinor, extraHourRateMinor }) => [
      extraPaxRateMinor,
      extraHourRateMinor,
    ]),
    [
      [10000, null],
      [null, 20000],
    ],
  );
});

test("the service Hours control keeps typed decimals in the estimate", async () => {
  const { ServiceDetail } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  await render(ServiceDetail, {
    preview: true,
    item: {
      ...service,
      pricingMode: "rate",
      rateUnit: "hour",
      basePriceMinor: 100000,
    },
  });

  const hours = input("Hours");
  await act(async () => hours.focus());
  await change("Hours", "3.5");
  await act(async () => hours.blur());

  assert.equal(hours.value, "3.5");
  assert.match(document.body.textContent, /₱3,500/);

  await act(async () => hours.focus());
  await change("Hours", "3.1");
  await act(async () => hours.blur());

  assert.equal(hours.value, "3.1");
  assert.match(document.body.textContent, /₱3,100/);

  await act(async () => hours.focus());
  await change("Hours", "4.1");
  await act(async () => hours.blur());
  await act(async () =>
    document.querySelector('[aria-label="Decrease Hours"]').click(),
  );

  assert.equal(hours.value, "3.6");
});

test("subscription: cancelling a blocked editor keeps the unused upload", async () => {
  const access = await subscriptionHarness(server, { createElement, act });
  let closed = false;

  await render(() =>
    access.gate(({ manageBlocked }) =>
      createElement(PackageEditor, {
        initial: null,
        blockedReason: manageBlocked,
        onClose: () => {
          closed = true;
        },
        onSaved: () => {},
        catalogScope: "organizer",
        organizerSlug: "org",
        onSave: async () => {},
      }),
    ),
  );
  const file = document.querySelector('input[type="file"]');

  Object.defineProperty(file, "files", {
    configurable: true,
    value: [new window.File(["x"], "a.jpg", { type: "image/jpeg" })],
  });
  await act(async () =>
    file.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await flush();
  await access.set("expired");
  assert.ok(file.closest("fieldset[disabled]") !== null);
  await access.noWrite(document.querySelector('[aria-label="Cancel"]'));
  assert.ok(closed);
});

test("search and switching service editors keep the unsaved price with the right service", async () => {
  const saves = await editServices({
    references: [serviceOption(service), serviceOption(second)],
  });
  await pickService();
  await click("Optional service");
  await change("Price to add", "3000");
  await change("Search services", "Music");
  await pickService();
  assert.equal(document.querySelectorAll(".pes-service-row").length, 1);
  assert.match(
    document.querySelector(".pes-service-context").textContent,
    /Celebration · Music/,
  );
  assert.equal(hasField("Price to add"), false);
  await change("Search services", "");
  await click("Edit Photography");
  assert.equal(input("Price to add").value, "3000");
  await click("Save changes");
  assert.deepEqual(
    saves[0].map((row) => [row.serviceId, row.addPriceMinor]),
    [
      [service.id, 300000],
      [second.id, 0],
    ],
  );
});

test("options open inline, keep their fee when changing terms, and require a positive fee", async () => {
  const saves = await editServices({});
  await pickService();
  await click("Optional service");
  await click("Save changes");
  assert.equal(saves.length, 0);
  assert.match(fieldError("Price to add"), /positive/);
  await change("Price to add", "3000");
  await toggle(standalone);
  assert.ok(input("How to charge").disabled);
  assert.equal(input("Price to add").value, "3000");
  await click("Save changes");
  assert.equal(saves[0][0].addPriceMinor, 300000);
  assert.equal(saves[0][0].basePriceMinor, 0);
  await click("Included");
  await click("Save changes");
  assert.equal(saves[1][0].addPriceMinor, 0);
});
