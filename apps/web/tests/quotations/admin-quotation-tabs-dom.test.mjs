import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const nativeFetch = globalThis.fetch;
const time = "2026-11-19T00:00:00.000Z";

let server, window, React, act, createRoot, cacheDir;
let BookingRequestPage, NotificationProvider;
let root, container, failRefresh;

const booking = {
  id: "booking-1",
  reference: "BR-1",
  eventType: "Wedding",
  organizerId: "org",
  contact: { name: "Customer", email: "c@example.test", phone: null },
  inquiryDetails: { contact: { name: "Customer" } },
  requestedDayCount: 1,
  eventDays: [
    {
      id: "day-1",
      date: "2099-07-08",
      startsAt: null,
      endsAt: null,
      endDate: null,
      venueId: null,
      venueName: null,
      venueDetails: null,
      setup: null,
      services: [],
      status: "requested",
      replacementEventDayId: null,
    },
  ],
  requestedServices: [],
  statusHistory: [],
  timeZone: "Asia/Manila",
  createdAt: time,
  submittedAt: time,
  updatedAt: time,
  status: "under_review",
  salesMilestone: null,
};

const preparation = {
  eventDayId: "day-1",
  bookingRequestId: "booking-1",
  expectedScopeRevision: "a".repeat(64),
  expectedPricingRevision: "b".repeat(64),
  expectedDayUpdatedAt: "day-revision",
  currentOffer: null,
  draft: null,
  items: [
    {
      item: {
        id: "item-1",
        type: "service",
        packageId: null,
        venueId: null,
        serviceId: "service-1",
        name: "DJ",
        description: null,
        fixedPriceMinor: 120000,
        totalHours: 3,
        sortOrder: 0,
      },
      amountMinor: 120000,
      blockers: [],
    },
  ],
  blockers: [],
};

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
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
    "HTMLDialogElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "requestAnimationFrame",
  ])
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url) => {
    const { pathname } = new URL(String(url));

    if (pathname.endsWith("/admin/booking-requests/booking-1"))
      return failRefresh
        ? json({ error: "Try later" }, 503)
        : json({ bookingRequest: booking });

    if (pathname.endsWith("/comparison")) return json(null);

    if (pathname.endsWith("/prepare")) return json({ preparation });

    if (pathname.endsWith("/quotations"))
      return json({
        bookingRequestId: "booking-1",
        quotations: [],
        currentOffer: null,
        nextCursor: null,
      });

    return json({});
  };
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  cacheDir = await mkdtemp(join(tmpdir(), "admin-quotation-tabs-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    cacheDir,
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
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
  ({ BookingRequestPage } = await server.ssrLoadModule(
    "/src/components/workspaces/admin/booking-requests/BookingRequestPage.tsx",
  ));
  ({ NotificationProvider } = await server.ssrLoadModule(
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
});
after(async () => {
  globalThis.fetch = nativeFetch;
  await server?.close();

  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });

  window?.close();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const label = (el) => el.getAttribute("aria-label") ?? el.textContent.trim();

async function press(el, name) {
  assert.ok(el, `missing button ${name}`);
  assert.equal(el.disabled, false, `${name} is disabled`);
  await act(async () =>
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  await settle();
}

const click = (name, scope = document) =>
  press(
    [...scope.querySelectorAll("button")].find((el) => label(el) === name),
    name,
  );

const openTab = (panel) =>
  press(document.getElementById(`booking-tab-${panel}`), `${panel} tab`);

async function type(input, value) {
  const { set } = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  );
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const dialog = () => document.querySelector("dialog");

const editorOpen = () =>
  !!container.querySelector("#booking-request-quotation-panel .bq");

const feeShown = () =>
  /Transport/.test(
    container.querySelector("#booking-request-quotation-panel")?.textContent ??
      "",
  );

async function openQuotation({ addFee }) {
  failRefresh = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      React.createElement(
        NotificationProvider,
        null,
        React.createElement(BookingRequestPage, {
          bookingRequestId: "booking-1",
        }),
      ),
    ),
  );
  await settle();
  await openTab("quotation");
  await settle();
  assert.equal(editorOpen(), true);

  if (!addFee) return;

  await click("Add fee", container);
  const [name, amount] = dialog().querySelectorAll("input");
  await type(name, "Transport");
  await type(amount, "500");
  const actions = [...dialog().querySelectorAll("button")];
  await press(actions.at(-1), "dialog submit");
  assert.equal(!!dialog(), false);
  assert.equal(feeShown(), true);
}

test("staying on the quotation tab keeps an unsaved fee", async () => {
  await openQuotation({ addFee: true });
  await openTab("details");
  assert.match(dialog()?.textContent ?? "", /Discard unsaved edits\?/);
  await click("Stay", dialog());
  assert.equal(!!dialog(), false);
  assert.equal(feeShown(), true);
});

test("discarding leaves the quotation tab after one confirmation", async () => {
  await openQuotation({ addFee: true });
  await openTab("details");
  assert.ok(dialog(), "expected the discard confirmation");
  await click("Discard edits", dialog());
  assert.equal(!!dialog(), false);
  assert.equal(editorOpen(), false);
  assert.ok(container.querySelector("#booking-request-details-panel"));
});

test("an unedited quotation switches tabs without asking", async () => {
  await openQuotation({ addFee: false });
  await openTab("details");
  assert.equal(!!dialog(), false);
  assert.equal(editorOpen(), false);
});

test("a failed refresh hides the page and a retry restores an unsaved fee", async () => {
  await openQuotation({ addFee: true });
  failRefresh = true;
  await click("Refresh request and days", container);
  assert.ok(container.querySelector(".booking-request-load-error"));
  assert.equal(
    !!container
      .querySelector("#booking-request-quotation-panel")
      ?.closest("[hidden]"),
    true,
  );
  failRefresh = false;
  await click("Try again", container);
  assert.equal(!!container.querySelector(".booking-request-load-error"), false);
  assert.equal(feeShown(), true);
  assert.equal(!!container.querySelector("[hidden] .bq"), false);
});

test("a successful refresh keeps an unsaved fee without asking", async () => {
  await openQuotation({ addFee: true });
  await click("Refresh request and days", container);
  assert.equal(!!dialog(), false);
  assert.equal(feeShown(), true);
});
