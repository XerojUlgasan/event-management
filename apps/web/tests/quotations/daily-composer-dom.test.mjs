import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Composer, root, container, scenario;

const calls = [];

const originalFetch = globalThis.fetch;

const days = [
  { id: "day-1", date: "2099-07-08" },
  { id: "day-2", date: "2099-07-09" },
];

const item = {
  id: "item-1",
  type: "service",
  packageId: null,
  venueId: null,
  serviceId: "service-1",
  name: "DJ",
  description: null,
  fixedPriceMinor: 100000,
  hourlyRateMinor: 20000,
  includedHours: 2,
  totalHours: 3,
  sortOrder: 0,
};

function preparation(day) {
  return {
    eventDayId: day,
    bookingRequestId: "inquiry-1",
    expectedScopeRevision: "a".repeat(64),
    expectedPricingRevision: "b".repeat(64),
    expectedDayUpdatedAt: "day-revision",
    currentOffer: null,
    draft: null,
    items: [
      {
        item: { ...item, id: `item-${day}` },
        amountMinor: 120000,
        blockers: [],
      },
    ],
    blockers: [],
  };
}

function response(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

before(async () => {
  window = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "requestAnimationFrame",
  ])
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), ...options });
    const path = new URL(String(url));

    if (options.method === "GET") {
      if (path.pathname.endsWith("/comparison"))
        return response(scenario.comparison ?? null);

      const day = path.searchParams.get("eventDayId");

      return response({
        preparation: scenario.preparations?.[day] ?? preparation(day),
      });
    }

    if (path.pathname.endsWith("/draft")) {
      if (scenario.draftStatus)
        return response({ error: "Draft changed" }, scenario.draftStatus);

      const body = JSON.parse(options.body);

      return response({
        draft: {
          eventDayId: body.eventDayId,
          revision: `draft-${body.eventDayId}`,
          reviewedAt: body.reviewed ? "2026-12-21T00:00:00Z" : null,
          items: body.items,
          terms: body.terms,
          revisionReason: body.revisionReason,
        },
      });
    }

    if (path.pathname.endsWith("/send"))
      return response({ error: "Try again" }, 503);

    throw new Error(`Unexpected request ${url}`);
  };
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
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
  ({ QuotationComposer: Composer } = await server.ssrLoadModule(
    "/src/components/quotations/QuotationComposer.tsx",
  ));
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());

  root = null;
  container?.remove();
  calls.length = 0;
});
after(async () => {
  globalThis.fetch = originalFetch;
  await server.close();
  window.close();
});

async function render(config = {}, overrides = {}) {
  scenario = config;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      React.createElement(Composer, {
        bookingId: "inquiry-1",
        organizerId: "org",
        days,
        currentOffer: null,
        onSent() {},
        ...overrides,
      }),
    ),
  );
}

function button(name, scope = document) {
  const result = [...scope.querySelectorAll("button")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent.trim()) === name,
  );

  assert.ok(result, `missing button ${name}`);

  return result;
}

async function click(name, scope = document) {
  const el = button(name, scope);
  assert.equal(el.disabled, false);
  await act(async () =>
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
}

async function change(label, value, scope = document) {
  const field = [...scope.querySelectorAll("label")].find(
    (el) => el.textContent.trim() === label,
  );

  assert.ok(field, `missing label ${label}`);
  const input =
    field.querySelector("input, textarea, select") ??
    document.getElementById(field.htmlFor);
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  ).set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(
      new window.Event(input.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}

async function add(type, name, amount) {
  await click(`Add ${type}`);
  const dialog = document.querySelector("dialog");
  await change("Name", name, dialog);
  await change("Amount (₱)", amount, dialog);
  await click("Save", dialog);
}

function posts(suffix) {
  return calls.filter(
    (request) =>
      request.method === "POST" &&
      new URL(request.url).pathname.endsWith(suffix),
  );
}

test("fixed charges are read only; multiple fees and discounts can be edited, removed and restored", async () => {
  await render();
  assert.match(container.textContent, /Fixed from the event day/);
  assert.match(container.textContent, /DJ/);
  assert.equal(container.querySelectorAll("input").length, 0);
  await add("fee", "Transport", "500");
  await add("fee", "Setup", "200");
  await add("discount", "Loyalty", "100");
  await click("Edit Setup");
  const dialog = document.querySelector("dialog");
  await change("Amount (₱)", "250", dialog);
  await click("Save", dialog);
  await click("Delete Transport");
  assert.equal(
    container.querySelector('[aria-label="Delete Transport"]'),
    null,
  );
  await click("Undo");
  assert.match(container.textContent, /Transport/);
  await click("Confirm day 1");
  const payload = JSON.parse(posts("/draft")[0].body);
  assert.equal(payload.reviewed, true);
  assert.deepEqual(
    payload.items
      .filter((row) => row.type === "fee")
      .map((row) => [row.name, row.fixedPriceMinor]),
    [
      ["Transport", 50000],
      ["Setup", 25000],
    ],
  );
  assert.equal(
    payload.items.find((row) => row.type === "discount").fixedPriceMinor,
    10000,
  );
  assert.ok(button("Confirm day 2"));
});

test("confirming both days opens review and uncertain send retries the same request", async () => {
  await render();
  await click("Confirm day 1");
  await click("Confirm day 2");
  const dialog = document.querySelector("dialog");
  assert.match(dialog.textContent, /One quotation covers all event days/);
  assert.match(dialog.textContent, /Day 1/);
  assert.match(dialog.textContent, /Day 2/);
  assert.equal(
    [...dialog.querySelectorAll("select")].find((el) =>
      el.closest("label").textContent.includes("Quotation expiry"),
    ).value,
    "7",
  );
  await click("Send quotation", dialog);
  await click("Send quotation", dialog);

  const [first, second] = posts("/send").map((request) =>
    JSON.parse(request.body),
  );

  assert.equal(first.requestId, second.requestId);
  assert.deepEqual(
    first.days,
    days.map((day) => ({
      eventDayId: day.id,
      expectedDraftRevision: `draft-${day.id}`,
      expectedPendingReviewIds: [],
    })),
  );
  assert.deepEqual(first.downPayment, { type: "percentage", value: 20 });
  assert.equal(first.expiryDays, 7);
  assert.match(dialog.textContent, /Try again/);
});

test("draft navigation asks before discarding unsaved adjustments", async () => {
  const navigationRef = React.createRef();
  let departures = 0;
  await render({}, { navigationRef });
  await add("fee", "Transport", "500");
  await act(async () => navigationRef.current.requestLeave(() => departures++));
  const dialog = document.querySelector("dialog");
  assert.match(dialog.textContent, /Discard unsaved edits/);
  assert.equal(departures, 0);
  await click("Stay", dialog);
  assert.equal(departures, 0);
  await act(async () => navigationRef.current.requestLeave(() => departures++));
  await click("Discard edits", document.querySelector("dialog"));
  assert.equal(departures, 1);
});

test("stale draft error keeps unsaved adjustments available for recovery", async () => {
  await render({ draftStatus: 409 });
  await add("fee", "Transport", "500");
  await click("Confirm day 1");
  assert.match(
    container.querySelector('[role="alert"]').textContent,
    /Draft changed/,
  );
  assert.match(container.textContent, /Transport/);
  assert.equal(
    JSON.parse(posts("/draft")[0].body).items.find(
      (row) => row.name === "Transport",
    ).fixedPriceMinor,
    50000,
  );
  scenario.draftStatus = undefined;
  await click("Confirm day 1");
  assert.ok(button("Confirm day 2"));
});

test("changed day requires its own revision reason and sends pending review IDs", async () => {
  const previous = { ...item, id: "previous", amountMinor: 120000 };
  const currentOffer = {
    id: "booking-quote",
    terms: null,
    days: [{ eventDayId: "day-1", items: [previous] }],
  };
  const comparison = { reviews: [{ id: "review-1", status: "pending" }] };
  await render({ comparison }, { currentOffer, days: [days[0]] });
  await click("Confirm day 1");
  assert.match(container.textContent, /Enter a reason/);
  assert.equal(posts("/draft").length, 0);
  await change("Reason for this day’s revision", "Venue changed");
  await click("Confirm day 1");
  assert.equal(
    JSON.parse(posts("/draft")[0].body).revisionReason,
    "Venue changed",
  );
  await click("Send quotation", document.querySelector("dialog"));
  assert.deepEqual(
    JSON.parse(posts("/send")[0].body).days[0].expectedPendingReviewIds,
    ["review-1"],
  );
});
