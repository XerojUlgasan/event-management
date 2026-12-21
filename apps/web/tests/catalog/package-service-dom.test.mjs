import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";
import {
  calendarDateInTimeZone,
  shiftCalendarDate,
} from "@event-management/contracts/calendar-date";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

let window,
  server,
  cache,
  act,
  createElement,
  useState,
  useSyncExternalStore,
  createRoot,
  Terms,
  PackageEditor,
  ServiceEditor,
  VenueEditor,
  CatalogEditor,
  CustomerCatalogPage,
  PublicCatalog,
  Provider;
let root, container, requests, failReset;
let uploadThumbnail;

const service = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "photo",
  name: "Photography",
  description: "Coverage",
  imageUrl: null,
  fixedPricePesos: 5000,
  includedHours: 4,
  hourlyRatePesos: 900,
  sections: [],
};

const second = {
  ...service,
  id: "66666666-6666-4666-8666-666666666666",
  name: "Music",
  slug: "music",
};

const widget = {
  id: "22222222-2222-4222-8222-222222222222",
  type: "service",
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  markdown: "",
  media: null,
  alt: "",
  caption: "",
  autoplay: false,
  serviceId: service.id,
  service: {
    id: service.id,
    slug: service.slug,
    name: service.name,
    description: service.description,
    imageUrl: service.imageUrl,
  },
};

const packageItem = {
  id: "33333333-3333-4333-8333-333333333333",
  slug: "package",
  name: "Celebration",
  description: "",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 1000000 },
  sections: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      title: "",
      widgets: [widget],
    },
  ],
  addonServices: [],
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
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const { pathname } = new URL(url);

    if (pathname.endsWith("/admin/catalog-media") && uploadThumbnail)
      return uploadThumbnail();

    if (pathname.endsWith(`/admin/services/${service.id}`))
      return failReset ? json({ error: "unavailable" }, 500) : json(service);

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
  ({ ServiceTermsDialog: Terms } = await server.ssrLoadModule(
    "/src/components/catalog/ServiceTermsDialog.tsx",
  ));
  ({ PackageEditor } = await server.ssrLoadModule(
    "/src/components/catalog/PackageEditor.tsx",
  ));
  ({ ServiceEditor } = await server.ssrLoadModule(
    "/src/components/catalog/ServiceEditor.tsx",
  ));
  ({ VenueEditor } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/catalog/VenueEditor.tsx",
  ));
  ({ CatalogEditor } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogEditor.tsx",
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
  failReset = false;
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
      ((["Photography", "Music"].includes(name)
        ? node.classList.contains("pe-reference-option")
        : ["Private package details", "Package details"].includes(name)) &&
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
    ? document.getElementById(labelNode.htmlFor)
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
    ["₱10,000 total", "Up to 100 guests", "Wedding"],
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

    const card = container.querySelector(".customer-catalog-offers article");
    const trigger = button(`Open ${item.name}`);
    assert.ok(card);
    assert.deepEqual(
      [...card.querySelectorAll("button, a, summary")],
      [trigger],
    );
    assert.equal(trigger.type, "button");
    assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
    assert.equal(card.querySelector("h3").textContent, item.name);
    assert.ok(
      card.querySelector('.ui-listing-card-chevron[aria-hidden="true"]'),
    );
    assert.equal(card.querySelector(".ui-listing-card-actions"), null);

    for (const detail of details) assert.ok(card.textContent.includes(detail));

    const thumbnail = card.querySelector(".ui-catalog-thumbnail");
    const image = thumbnail.querySelector("img");

    if (kind === "service") {
      assert.match(image.getAttribute("src"), /\/photos\/photo\.jpg$/);
      image.dispatchEvent(new window.Event("error"));
      assert.equal(image.hidden, true);
    } else {
      assert.equal(image, null);
    }

    assert.ok(thumbnail.querySelector(".ui-catalog-thumbnail-brand"));

    const filter = button("Show filters");
    filter.focus();
    assert.equal(document.activeElement, filter);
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
    assert.equal(document.activeElement, trigger);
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
  assert.equal(container.querySelector(".customer-catalog-offers"), null);
  await act(async () => trigger.click());
  assert.deepEqual(opened, [{ entity: "service", id: service.id }, trigger]);
});

test("legacy included settings stay unspecified until saved; reset failure can retry and Escape restores focus", async () => {
  let saved;
  function Harness() {
    const [open, setOpen] = useState(false);

    return createElement(
      "div",
      null,
      createElement(
        "button",
        { onClick: () => setOpen(true) },
        "Open settings",
      ),
      open &&
        createElement(Terms, {
          serviceId: service.id,
          terms: { includedHours: null, hourlyRatePesos: null },
          onSave: (value) => {
            saved = value;
            setOpen(false);
          },
          onClose: () => setOpen(false),
        }),
    );
  }
  await render(Harness);
  button("Open settings").focus();
  await click("Open settings");
  assert.equal(input("Included hours").value, "");
  assert.equal(input("Excess hourly rate").value, "");
  assert.equal(requests.length, 0);
  failReset = true;
  await click("Reset to defaults");
  assert.match(document.body.textContent, /Could not load service defaults/);
  assert.equal(input("Included hours").value, "");
  failReset = false;
  await click("Reset to defaults");
  assert.equal(input("Included hours").value, "4");
  assert.equal(input("Excess hourly rate").value, "900");
  await change("Included hours", "0");
  await click("Save settings");
  assert.match(document.body.textContent, /positive whole numbers/);
  assert.equal(saved, undefined);
  await act(async () =>
    document
      .querySelector("dialog")
      .dispatchEvent(
        new window.Event("cancel", { bubbles: false, cancelable: true }),
      ),
  );
  await flush();
  assert.equal(document.activeElement, button("Open settings"));
});

test("private package details do not expose booking add-ons", async () => {
  await render(PackageEditor, {
    initial: packageItem,
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });
  await click("Private package details");
  assert.doesNotMatch(document.body.textContent, /Add-on services/);
  assert.equal(
    [...document.querySelectorAll("button")].some(
      (node) => node.textContent.trim() === "Add service",
    ),
    false,
  );
});

test("details modal dismisses on Escape and restores its opener", async () => {
  await render(PackageEditor, {
    initial: packageItem,
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });
  const opener = button("Private package details");
  opener.focus();
  await click("Private package details");

  const modal = [...document.querySelectorAll("dialog")].find((node) =>
    node.textContent.includes("Maximum guests"),
  );

  assert.ok(modal?.open);
  await act(async () =>
    modal.dispatchEvent(new window.Event("cancel", { cancelable: true })),
  );
  await flush();
  assert.equal(modal.isConnected, false);
  assert.equal(document.activeElement, opener);
});

test("thumbnail Escape does not dismiss the details modal", async () => {
  await render(PackageEditor, {
    initial: { ...packageItem, imageUrl: "https://example.test/thumbnail.png" },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });
  await click("Private package details");
  await click("View thumbnail full size");
  const lightbox = document.querySelector(
    'dialog[aria-label="Thumbnail preview"]',
  );
  const details = lightbox.closest("dialog.modal-backdrop");
  assert.ok(lightbox.open && details.open);
  const event = new window.Event("cancel", { cancelable: true });
  await act(async () => lightbox.dispatchEvent(event));
  assert.equal(event.defaultPrevented, false);
  assert.ok(details.isConnected && details.open);
});

async function chooseThumbnail(file) {
  const input = document.querySelector(
    'input[aria-label="Choose card thumbnail"]',
  );
  assert.ok(input);
  Object.defineProperty(input, "files", {
    configurable: true,
    value: file ? [file] : [],
  });
  await act(async () =>
    input.dispatchEvent(new window.Event("change", { bubbles: true })),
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

test("package setup holds details through missing, pending and failed uploads and cancels without saving", async () => {
  let closed = false;
  await render(PackageEditor, {
    initial: null,
    onClose: () => {
      closed = true;
    },
    onSaved: () => assert.fail(),
  });
  await change("Package name", "Garden wedding");
  await change("Maximum guests", "80");
  await change("Total price", "65000");
  await click("Wedding");
  await click("Continue to editor");
  assert.match(
    document.querySelector(".catalog-setup [role=alert]").textContent,
    /thumbnail/,
  );
  let complete;
  uploadThumbnail = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  await chooseThumbnail(thumbnailFile);
  assert.equal(button("Uploading…").disabled, true);
  assert.equal(document.querySelector("button[type=submit]").disabled, true);
  await act(async () => complete(json({ error: "failed" }, 502)));
  assert.equal(button("Continue to editor").disabled, true);
  assert.equal(input("Package name").value, "Garden wedding");
  const image = uploadedImage();
  uploadThumbnail = () => json(image);
  const drop = new window.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { files: [thumbnailFile] },
  });
  await act(async () =>
    document.querySelector(".catalog-thumbnail-drop").dispatchEvent(drop),
  );
  assert.equal(document.querySelector(".catalog-setup [role=alert]"), null);
  assert.match(
    document.querySelector(".ui-listing-card").textContent,
    /Garden wedding.*65,000.*80/,
  );
  const preview = document.querySelector(
    ".catalog-setup [data-catalog-thumbnail-image]",
  );
  await act(async () => preview.dispatchEvent(new window.Event("error")));
  assert.equal(button("Continue to editor").disabled, true);
  await click("Cancel");
  assert.ok(closed);
  assert.ok(
    requests.some((url) => url.endsWith("/admin/catalog-media/" + image.id)),
  );
  assert.ok(!requests.some((url) => url.endsWith("/admin/packages")));
});

test("fixed service keeps its canvas photo through thumbnail replacement and a save retry", async () => {
  const saves = [];
  const first = uploadedImage(),
    second = uploadedImage();
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async (form, id) => {
      saves.push({ form, id });

      if (saves.length === 1) throw new Error("Retry save");
    },
  });
  await change("Service name", "Coverage");
  await change("Description", "Full day");
  await click("Fixed + extra hours");
  await change("Fixed price", "5000");
  await change("Excess hourly rate", "900");
  uploadThumbnail = () => json(first);
  await chooseThumbnail(thumbnailFile);
  await click("Continue to editor");
  assert.ok(input("Included hours").required);
  await change("Included hours", "4");
  await click("Continue to editor");
  await click("Save changes");
  assert.equal(saves.length, 0);
  await click("Use thumbnail");
  await click("Back to setup");
  assert.equal(input("Included hours").value, "4");
  uploadThumbnail = () => json(second);
  await chooseThumbnail(thumbnailFile);
  await click("Continue to editor");
  await click("Save changes");
  await click("Save changes");
  assert.equal(saves.length, 2);
  assert.deepEqual(saves[0], saves[1]);
  assert.equal(saves[1].id, second.id);
  assert.equal(saves[1].form.sections[0].widgets[0].media.id, first.id);
  assert.equal(saves[1].form.hourlyRatePesos, 900);
  assert.ok(!requests.some((url) => url.endsWith("/" + first.id)));
});

test("hourly mode clears both fixed fields and uses a single uploaded photo", async () => {
  let saved;
  await render(ServiceEditor, {
    initial: null,
    onClose: () => {},
    onSaved: () => {},
    onSave: async (form, id) => {
      saved = { form, id };
    },
  });
  await change("Service name", "Event host");
  await change("Description", "Hosting");
  await click("Fixed + extra hours");
  await change("Fixed price", "2500");
  await change("Included hours", "2");
  await click("Hourly");
  await change("Hourly rate", "800");
  const image = uploadedImage();
  uploadThumbnail = () => json(image);
  await chooseThumbnail(thumbnailFile);
  uploadThumbnail = () => json({ error: "failed" }, 502);
  await chooseThumbnail(thumbnailFile);
  assert.equal(button("Continue to editor").disabled, true);
  await click("Keep current image");
  await click("Continue to editor");
  await click("Use thumbnail");
  await click("Save changes");
  assert.equal(saved.form.hourlyRatePesos, 800);
  assert.equal(saved.form.fixedPricePesos, null);
  assert.equal(saved.form.includedHours, null);
  assert.equal(saved.form.sections[0].widgets[0].media.id, image.id);
  assert.equal(saved.id, image.id);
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
  await chooseThumbnail(thumbnailFile);
  await click("Cancel");
  await act(async () => complete(json(image, 201)));
  assert.deepEqual(calls, [
    ["/v1/admin/catalog-media", "POST", "garden"],
    ["/v1/admin/catalog-media/" + image.id, "DELETE", "garden"],
  ]);
});

test("venue uploads and saves in organizer scope, independently of the draft canvas", async (t) => {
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
    assert.equal(draft.sections[0].widgets.length, 0);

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
  await change("Location", "Cavite");
  await change("Fixed price (PHP)", "12500");
  await chooseThumbnail(thumbnailFile);
  assert.match(
    document.querySelector(".catalog-setup article").textContent,
    /12,500/,
  );
  await click("Continue to editor");
  await click("Save venue");
  assert.equal(saved, true);
  assert.deepEqual(calls, [
    ["/v1/admin/catalog-media", "POST", "garden"],
    ["/v1/admin/venues", "POST", "garden"],
  ]);
});

test("private thumbnail replacement keeps the old image through cancellation and failure, then saves the new ID", async () => {
  const original = "https://example.test/original.png";
  const replacement = "https://example.test/replacement.png";
  const mediaId = "55555555-5555-4555-8555-555555555555";

  const imageUrl = () =>
    document
      .querySelector(".thumbnail-field [data-catalog-thumbnail-image]")
      ?.getAttribute("src");

  const saves = [];
  await render(PackageEditor, {
    initial: { ...packageItem, imageUrl: original },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async (_, id) => {
      saves.push(id);
    },
  });
  await click("Private package details");
  let pickerOpens = 0;
  document
    .querySelector('input[aria-label="Choose card thumbnail"]')
    .addEventListener("click", () => pickerOpens++);
  await click("Change image");
  await chooseThumbnail();
  assert.equal(pickerOpens, 1);
  assert.equal(imageUrl(), original);
  await chooseThumbnail(new File(["data"], "file.gif", { type: "image/gif" }));
  assert.match(
    document.querySelector(".thumbnail-field [role=alert]").textContent,
    /Choose a JPEG/,
  );

  const file = new File(["data"], "photo.png", { type: "image/png" });
  uploadThumbnail = () => json({ error: "Unavailable" }, 502);
  await chooseThumbnail(file);
  assert.equal(imageUrl(), original);
  assert.match(
    document.querySelector(".thumbnail-field [role=alert]").textContent,
    /upload failed/,
  );

  let completeUpload;
  uploadThumbnail = () =>
    new Promise((resolve) => {
      completeUpload = resolve;
    });
  await chooseThumbnail(file);
  assert.equal(imageUrl(), original);
  assert.equal(button("Use default").disabled, true);
  await click("Done");
  assert.equal(button("Save private package").disabled, true);
  await act(async () =>
    completeUpload(json({ ...uploadedImage(mediaId), url: replacement })),
  );
  await click("Private package details");
  assert.equal(imageUrl(), replacement);
  assert.equal(document.querySelector(".thumbnail-field [role=alert]"), null);
  await click("Done");
  assert.deepEqual(saves, []);
  await click("Save private package");
  assert.deepEqual(saves, [mediaId]);
});

test("unavailable private thumbnail displays branded artwork and resets with an explicit null", async () => {
  const saves = [];
  await render(PackageEditor, {
    initial: { ...packageItem, imageUrl: "https://example.test/missing.png" },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async (_, id) => {
      saves.push(id);
    },
  });
  await click("Private package details");
  const field = document.querySelector(".thumbnail-field");
  const image = field.querySelector("[data-catalog-thumbnail-image]");
  await act(async () => image.dispatchEvent(new window.Event("error")));
  assert.match(field.textContent, /Image unavailable/);
  assert.ok(field.querySelector(".ui-catalog-thumbnail-brand"));
  assert.equal(field.querySelector("[data-catalog-thumbnail-image]"), null);
  assert.ok(button("Change image"));
  await click("Use default");
  assert.match(field.textContent, /SALIKHA default image/);
  assert.equal(document.activeElement, button("Add image"));
  await click("Done");
  await click("Save private package");
  assert.deepEqual(saves, [null]);
});

test("blank editor name keeps the editor open and focuses its name field", async () => {
  await render(PackageEditor, {
    initial: { ...packageItem, name: "" },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });
  await click("Save private package");
  assert.match(document.body.textContent, /Enter a package name/);
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Private package name",
  );
  assert.equal(document.querySelector("dialog.modal-backdrop"), null);
});

test("service canvas validation returns to the editor rather than details", async () => {
  await render(CatalogEditor, {
    initial: { name: "Service", sections: [] },
    entity: "service",
    onClose: () => {},
    onSaved: () => {},
    onSave: async () => {},
    validate: () => undefined,
    validateCanvas: () => "Add a service image before saving.",
    renderDetails: () => "Details content",
    renderPreview: () => "Preview content",
  });
  await click("Preview");
  await click("Save changes");
  assert.match(document.body.textContent, /Add a service image before saving/);
  assert.equal(document.querySelector("dialog.modal-backdrop"), null);
  assert.ok(button("Preview"));
});

test("catalog editor does not show private add-on controls", async () => {
  await render(PackageEditor, {
    initial: packageItem,
    onClose: () => {},
    onSaved: () => {},
  });
  await click("Package details");
  assert.doesNotMatch(document.body.textContent, /Add-on services/);
});

test("the private package palette adds widgets without a section dropdown", async () => {
  await render(PackageEditor, {
    initial: {
      ...packageItem,
      sections: [
        ...packageItem.sections,
        {
          id: "77777777-7777-4777-8777-777777777777",
          title: "Second section",
          widgets: [],
        },
      ],
    },
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async () => {},
  });

  const sections = () => [...document.querySelectorAll(".pe-editor-section")];

  assert.equal(sections().length, 2);
  assert.doesNotMatch(document.body.textContent, /Add to section/);

  await click("Add Markdown");
  assert.deepEqual(
    sections().map((section) => section.querySelectorAll(".pe-widget").length),
    [2, 0],
  );

  await click("+ Add section");
  await click("Add Markdown");
  assert.deepEqual(
    sections().map((section) => section.querySelectorAll(".pe-widget").length),
    [2, 0, 1],
  );
});

test("an organizer listing reuses the canvas and persists sample content in this browser", async () => {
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
    await click("Add Markdown");
    await click("Add photo");
    await click("Photo settings");

    const photoSelect = input("Sample photo");
    const alternate = photoSelect.options[1].value;
    await act(async () => {
      photoSelect.value = alternate;
      photoSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await click("Done");
    assert.equal(
      document.querySelector("dialog.pe-overlay input[type=file]"),
      null,
    );
    await click("Save listing");

    const updated = getDemoListings(
      getDemoOrganizers().find(({ id }) => id === organizer.id),
      "packages",
    ).find(({ slug }) => slug === listing.slug);

    assert.equal(updated.image, listing.image);
    assert.deepEqual(
      updated.sections[0].widgets.map(({ type }) => type),
      ["markdown", "photo"],
    );
    assert.equal(updated.sections[0].widgets[1].media.url, alternate);
    assert.deepEqual(requests, []);
    await click(`Edit ${listing.title}`);
    assert.equal(
      document.querySelectorAll("dialog.pe-overlay .pe-widget").length,
      2,
    );
  } finally {
    window.localStorage.clear();
  }
});

test("Markdown widgets edit in place, render on blur, and save the source", async () => {
  let saved;
  await render(PackageEditor, {
    initial: packageItem,
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async (content) => {
      saved = structuredClone(content);
    },
  });
  await click("Add Markdown");
  const widgetBody = button("Edit Markdown widget").closest(".pe-widget-body");
  assert.equal(widgetBody.querySelector("h2")?.textContent, "Your heading");

  await click("Edit Markdown widget");
  const source = widgetBody.querySelector(
    'textarea[aria-label="Markdown content"]',
  );
  const markdown = "## New heading\n\nSome **bold text**.";
  assert.equal(document.activeElement, source);
  assert.match(source.value, /^## Your heading/);
  assert.equal(widgetBody.querySelector("h2"), null);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    setter.call(source, markdown);
    source.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const name = document.querySelector('[aria-label="Private package name"]');
  await act(async () => name.focus());
  assert.equal(document.activeElement, name);
  assert.equal(widgetBody.querySelector("textarea"), null);
  assert.equal(widgetBody.querySelector("h2")?.textContent, "New heading");
  assert.equal(widgetBody.querySelector("strong")?.textContent, "bold text");

  await click("Edit Markdown");
  const reopened = widgetBody.querySelector("textarea");
  assert.equal(reopened.value, markdown);
  const escape = new window.KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  await act(async () => reopened.dispatchEvent(escape));
  assert.ok(escape.defaultPrevented);
  assert.equal(document.activeElement, button("Edit Markdown widget"));

  await click("Undo");
  assert.equal(widgetBody.querySelector("h2")?.textContent, "Your heading");
  await click("Redo");
  await click("Save private package");
  assert.equal(saved.sections[0].widgets[1].markdown, markdown);
});

test("private editor keeps changes after a failed save and can retry", async () => {
  let attempts = 0;
  let saved;
  await render(PackageEditor, {
    initial: packageItem,
    onClose: () => {},
    onSaved: () => {},
    saveCustom: async (content) => {
      attempts++;

      if (attempts === 1) throw new Error("Synthetic save failure");

      saved = structuredClone(content);
    },
  });
  await click("Included service settings");
  await change("Included hours", "6");
  await click("Save settings");
  await click("Save private package");
  assert.match(document.body.textContent, /Synthetic save failure/);
  assert.equal(saved, undefined);
  await click("Save private package");
  assert.equal(saved.sections[0].columns, 24);
  assert.equal(saved.sections[0].widgets[0].w, 12);
  assert.equal(saved.sections[0].widgets[0].serviceTerms.includedHours, 6);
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
  isOrganizerAssistant: false,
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

    if (path.pathname.endsWith("/ai/agent-profile"))
      return json({ displayName: "Assistant", greeting: null });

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

  assert.equal(
    container.querySelector('button[aria-label="Create booking request"]'),
    null,
  );
  assert.deepEqual(submitted, []);
});

test("Messages keeps the chosen storefront package across searches and submits to the original conversation", async (t) => {
  let catalogLoads = 0;
  const posts = [];

  const submitted = await renderCustomerMessages(
    t,
    conversation,
    ({ pathname }, options) => {
      if (pathname.endsWith(`/organizers/${organizer.id}/inquiries`)) {
        assert.equal(options.method, "POST");
        posts.push(JSON.parse(options.body));

        return json({ inquiryId, conversationId: conversation.id }, 201);
      }

      assert.ok(pathname.endsWith(`/organizers/${organizer.slug}/catalog`));
      catalogLoads++;

      return json({
        organizer,
        items: [{ ...packageItem, collection: "packages" }],
      });
    },
  );

  await click("Create booking request");
  assert.match(document.querySelector("dialog").textContent, /To Test Events/);
  const day = container.querySelector('[aria-label="Event day 1"]');
  await act(async () => day.querySelector("summary").click());
  await click("Packages");
  await click(`Add ${packageItem.name}`);
  await change("Search packages", "no match");
  assert.equal(catalogLoads, 1);
  assert.match(document.body.textContent, /No packages match your search/);
  assert.match(day.textContent, /Celebration/);
  await change("Event type", "Wedding");
  await change("Contact name", "Test Customer");
  await change("Phone number", "09123456789");
  const eventDate = shiftCalendarDate(
    calendarDateInTimeZone(new Date(), "Asia/Manila"),
    7,
  );

  const datePicker = [
    ...document.querySelectorAll("fieldset.ui-date-picker"),
  ].find(
    (node) =>
      node.querySelector("legend")?.textContent.trim() === "Event date 1",
  );

  assert.ok(datePicker, "Missing date picker Event date 1");
  const dateTrigger = datePicker.querySelector("button[aria-expanded]");

  assert.ok(dateTrigger, "Missing date picker trigger");

  if (dateTrigger.getAttribute("aria-expanded") !== "true")
    await act(async () => dateTrigger.click());

  const dateChoice = [...datePicker.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === "In a week",
  );

  assert.ok(dateChoice, "Missing In a week shortcut");
  await act(async () => dateChoice.click());
  await flush();
  await click("Review booking request");
  assert.match(document.body.textContent, /Review your booking request/);
  assert.match(document.body.textContent, /Celebration/);
  assert.deepEqual(posts, []);
  assert.deepEqual(submitted, []);
  await click("Submit Booking Request");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].conversationId, conversation.id);
  assert.equal(posts[0].requestedDays.length, 1);
  assert.equal(posts[0].requestedDays[0].date, eventDate);
  assert.equal(posts[0].requestedDays[0].packageId, packageItem.id);
  assert.deepEqual(submitted, [conversation.id]);
});

for (const [name, fields] of [
  ["submitted booking", { bookingRequestId: inquiryId }],
  ["private assistant", { isOrganizerAssistant: true }],
]) {
  test(`Messages hides Create booking request in a ${name} conversation`, async (t) => {
    await renderCustomerMessages(t, { ...conversation, ...fields }, () =>
      assert.fail("No booking request expected"),
    );
    assert.equal(
      container.querySelector('[aria-label="Conversation"] h2').textContent,
      conversation.organizerName,
    );
    assert.equal(
      container.querySelector('button[aria-label="Create booking request"]'),
      null,
    );
  });
}
