import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Composer, Quotations;
let root, container, scenario, wrapperProps;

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
  fixedPriceMinor: 120000,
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

      if (path.pathname.endsWith("/quotations")) {
        if (scenario.historyStatus)
          return response({ error: "History down" }, scenario.historyStatus);

        return response({
          bookingRequestId: "inquiry-1",
          quotations: scenario.offer ? [scenario.offer] : [],
          currentOffer: scenario.offer ?? null,
          nextCursor: null,
        });
      }

      const day = path.searchParams.get("eventDayId");

      if (scenario.holdPrepare) await scenario.holdPrepare;

      if (scenario.prepareStatus)
        return response({ error: "Prepare down" }, scenario.prepareStatus);

      return response({
        preparation: scenario.preparations?.[day] ?? preparation(day),
      });
    }

    if (path.pathname.endsWith("/draft")) {
      if (scenario.draftStatus)
        return response(
          { error: scenario.draftError ?? "Draft changed" },
          scenario.draftStatus,
        );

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
      return response(
        { error: scenario.sendError ?? "Try again" },
        scenario.sendError ? 409 : 503,
      );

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
  ({ Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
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
    // A field that shows an error appends it to the label text.
    (el) => el.textContent.trim().startsWith(label),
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
  await click(`Add ${type}`, dialog);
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
  await click("Save changes", dialog);
  await click("Delete Transport");
  assert.ok(!container.querySelector('[aria-label="Delete Transport"]'));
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

test("adjustment validation focuses fields and cancel clears errors", async () => {
  await render();
  await click("Add fee");
  let dialog = document.querySelector("dialog");
  await click("Add fee", dialog);
  assert.match(dialog.textContent, /Enter a fee name/);
  assert.ok(document.activeElement === dialog.querySelector("input"));
  await click("Cancel", dialog);
  assert.doesNotMatch(container.textContent, /Enter a fee name/);
  await click("Add fee");
  dialog = document.querySelector("dialog");
  assert.doesNotMatch(dialog.textContent, /Enter a fee name/);
  await change("Name", "Travel", dialog);
  await click("Add fee", dialog);
  assert.match(dialog.textContent, /Enter an amount/);
  assert.ok(document.activeElement === dialog.querySelectorAll("input")[1]);
});

const staleDraft =
  "The event day, quotation or draft changed. Refresh before continuing";

const staleNotice = /This quotation has changed/;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

// Renders the editor inside the screen that reloads history around it.
async function renderScreen(config = {}, overrides = {}) {
  scenario = config;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  wrapperProps = {
    bookingId: "inquiry-1",
    admin: true,
    organizerId: "org",
    days: days.map((day) => ({ ...day, status: "requested" })),
    planningRevision: 0,
    ...overrides,
  };
  await act(async () =>
    root.render(React.createElement(Quotations, wrapperProps)),
  );
  await settle();
}

async function updateScreen(patch) {
  wrapperProps = { ...wrapperProps, ...patch };
  await act(async () =>
    root.render(React.createElement(Quotations, wrapperProps)),
  );
  await settle();
}

const savedByOther = (name = "Lights") => ({
  ...preparation("day-1"),
  draft: {
    eventDayId: "day-1",
    revision: "newer-draft",
    reviewedAt: null,
    terms: null,
    revisionReason: null,
    items: [
      {
        ...item,
        id: "other",
        type: "fee",
        serviceId: null,
        name,
        sortOrder: 1,
      },
    ],
  },
});

const lastDraft = () => JSON.parse(posts("/draft").at(-1).body);

test("adjustment window names its day and explains each invalid amount", async () => {
  await render();
  await act(async () =>
    container
      .querySelectorAll(".bq-tabs button")[1]
      .dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  await click("Add discount");
  const dialog = document.querySelector("dialog");
  assert.match(dialog.textContent, /Day 2 · .*9.*2099/);
  await change("Name", "Loyalty", dialog);

  for (const [amount, message] of [
    ["", /Enter an amount\./],
    ["0", /greater than ₱0/],
    ["-5", /greater than ₱0/],
    ["1.234", /up to two decimal places/],
    ["1,500", /a number such as 1500\.00/],
    ["abc", /a number such as 1500\.00/],
    ["5000", /exceeds the remaining charges for Day 2/],
  ]) {
    await change("Amount (₱)", amount, dialog);
    await click("Add discount", dialog);
    assert.match(dialog.textContent, message, `amount ${amount}`);
  }

  await click("Cancel", dialog);
  assert.equal(container.querySelectorAll('[role="alert"]').length, 0);
});

test("an unpriced service is named when saving is blocked", async () => {
  const blocker = "DJ is priced per hour. Set the requested hours first";
  await render({
    preparations: {
      "day-1": {
        ...preparation("day-1"),
        items: [
          {
            item: { ...item, fixedPriceMinor: null, totalHours: null },
            amountMinor: null,
            blockers: [blocker],
          },
        ],
        blockers: [blocker],
      },
    },
  });
  await click("Save draft");
  assert.match(
    container.querySelector('[role="alert"]').textContent,
    /DJ is priced per hour.*Fix this in Planning/,
  );
  assert.equal(posts("/draft").length, 0);
});

test("draft status reports unsaved and saved only after the server answers", async () => {
  await render({ draftStatus: 500 });
  await add("fee", "Transport", "500");

  const status = () => container.querySelector('[role="status"]').textContent;

  assert.equal(status(), "Unsaved changes on Day 1");
  await click("Save draft");
  assert.equal(status(), "Unsaved changes on Day 1");
  scenario.draftStatus = undefined;
  await click("Save draft");
  assert.equal(status(), "Day 1 draft saved");
  await click("Delete Transport");
  assert.equal(status(), "Unsaved changes on Day 1");
});

test("a stale draft keeps edits until the organizer confirms a refresh", async () => {
  await renderScreen({ draftStatus: 409, draftError: staleDraft });
  await add("fee", "Transport", "500");
  await click("Save draft");
  assert.match(container.textContent, staleNotice);
  assert.match(container.textContent, /Transport/);
  await click("Refresh quotation", container);
  await click("Keep editing", document.querySelector("dialog"));
  assert.match(container.textContent, /Transport/);
  scenario = { preparations: { "day-1": savedByOther() } };
  await click("Refresh quotation", container);
  await click("Refresh quotation", document.querySelector("dialog"));
  await settle();
  assert.doesNotMatch(container.textContent, /Transport/);
  assert.match(container.textContent, /Lights/);
  assert.doesNotMatch(container.textContent, staleNotice);
  assert.equal(posts("/draft").length, 1);
  assert.equal(posts("/send").length, 0);
  await add("fee", "Setup", "100");
  await click("Save draft");
  assert.equal(lastDraft().expectedDraftRevision, "newer-draft");
});

for (const failure of ["historyStatus", "prepareStatus"])
  test(`a failed refresh (${failure}) keeps edits and can be retried`, async () => {
    await renderScreen({ draftStatus: 409, draftError: staleDraft });
    await add("fee", "Transport", "500");
    await click("Save draft");
    scenario = { [failure]: 503 };
    await click("Refresh quotation", container);
    await click("Refresh quotation", document.querySelector("dialog"));
    await settle();
    assert.match(container.textContent, /(History|Prepare) down/);
    assert.match(container.textContent, /Transport/);
    assert.equal(button("Save draft").disabled, false);
    scenario = {};
    await click("Refresh quotation", container);
    await click("Refresh quotation", document.querySelector("dialog"));
    await settle();
    assert.doesNotMatch(container.textContent, /down|Transport/);
  });

test("other conflicts keep the server's message without a refresh", async () => {
  await renderScreen({
    draftStatus: 409,
    draftError: "This event day is closed for quotation",
  });
  await add("fee", "Transport", "500");
  await click("Save draft");
  assert.match(container.textContent, /closed for quotation/);
  assert.doesNotMatch(container.textContent, /Refresh quotation/);
});

test("a stale send offers a refresh and never sends again by itself", async () => {
  await renderScreen({
    sendError: "The quotation reviews changed. Refresh before sending",
  });
  await click("Confirm day 1");
  await click("Confirm day 2");
  const dialog = document.querySelector("dialog");
  await click("Send quotation", dialog);
  assert.match(dialog.textContent, /has changed\. It was not sent/);
  await click("Refresh quotation", dialog);
  await settle();
  assert.equal(document.querySelectorAll("dialog").length, 0);
  assert.equal(posts("/send").length, 1);
});

test("saving Planning keeps an unsaved fee and warns only if the quote changed", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  await updateScreen({ planningRevision: 1 });
  assert.match(container.textContent, /Transport/);
  assert.doesNotMatch(container.textContent, staleNotice);
  scenario = {
    preparations: {
      "day-1": {
        ...preparation("day-1"),
        expectedScopeRevision: "c".repeat(64),
      },
      "day-2": {
        ...preparation("day-2"),
        items: [
          {
            item: { ...item, name: "Band" },
            amountMinor: 120000,
            blockers: [],
          },
        ],
      },
    },
  };
  await updateScreen({ planningRevision: 2 });
  assert.match(container.textContent, /Transport/);
  assert.match(container.textContent, staleNotice);
  const second = [...container.querySelectorAll(".bq-tabs button")][1];
  await act(async () =>
    second.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  assert.match(container.textContent, /Band/);
});

test("saving Planning with nothing unsaved loads the new charges quietly", async () => {
  await renderScreen();
  scenario = { preparations: { "day-1": savedByOther() } };
  await updateScreen({ planningRevision: 1 });
  assert.match(container.textContent, /Lights/);
  assert.doesNotMatch(container.textContent, staleNotice);
});

test("an event day added elsewhere keeps an unsaved fee", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  await updateScreen({
    days: [
      ...wrapperProps.days,
      { id: "day-3", date: "2099-07-10", status: "requested" },
    ],
  });
  assert.match(container.textContent, /Transport/);
  assert.match(container.textContent, /Day 3/);
});

test("a reload that overlaps a save cannot restore the older draft", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  let release;
  scenario = { holdPrepare: new Promise((resolve) => (release = resolve)) };
  await updateScreen({ planningRevision: 1 });
  await click("Save draft");
  const saved = lastDraft();
  scenario = {
    preparations: {
      "day-1": {
        ...preparation("day-1"),
        draft: {
          eventDayId: "day-1",
          revision: "draft-day-1",
          reviewedAt: null,
          items: saved.items,
          terms: null,
          revisionReason: null,
        },
      },
    },
  };
  release();
  await settle();
  await settle();
  assert.match(container.textContent, /Transport/);
  await click("Save draft");
  assert.equal(lastDraft().expectedDraftRevision, "draft-day-1");
});

test("organizers see why a quotation is locked and customers do not", async () => {
  const scheduled = days.map((day) => ({ ...day, status: "scheduled" }));

  await renderScreen({}, { days: scheduled, readOnly: true });
  assert.match(container.textContent, /an event day has been scheduled/);
  await updateScreen({ days, readOnly: true });
  assert.match(container.textContent, /This booking is closed/);
  await updateScreen({ days: undefined });
  assert.doesNotMatch(container.textContent, /closed|scheduled/);
  await updateScreen({ admin: false, organizerId: undefined, days: scheduled });
  assert.doesNotMatch(container.textContent, /read-only|closed/);
});

test("scheduling a day tells the organizer their unsaved fee was not saved", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  await updateScreen({
    days: wrapperProps.days.map((day) => ({ ...day, status: "scheduled" })),
  });
  assert.match(container.textContent, /an event day has been scheduled/);
  assert.match(container.textContent, /Your unsaved changes were not saved/);
});

test("removing a day closes its open window and reports lost edits", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  await click("Add fee");
  await change("Name", "Parking", document.querySelector("dialog"));
  await updateScreen({ days: [wrapperProps.days[1]] });
  assert.equal(document.querySelectorAll("dialog").length, 0);
  assert.match(container.textContent, /Jul.* 8.*can no longer be quoted/);
  assert.doesNotMatch(container.textContent, /Transport|Parking/);
  await click("Save draft");
  assert.equal(lastDraft().eventDayId, "day-2");
  assert.deepEqual(
    lastDraft().items.map((row) => row.type),
    ["service"],
  );
});

test("a day added before sending offers a refresh that reloads the booking", async () => {
  let reloads = 0;
  await renderScreen(
    { sendError: "All active event days must be reviewed" },
    { onRefreshBooking: () => reloads++ },
  );
  await click("Confirm day 1");
  await click("Confirm day 2");
  const dialog = document.querySelector("dialog");
  await click("Send quotation", dialog);
  assert.match(dialog.textContent, /It was not sent/);
  await click("Refresh quotation", dialog);
  await settle();
  assert.equal(reloads, 1);
});

test("text typed in an open window counts as unsaved when a day is scheduled", async () => {
  await renderScreen();
  await click("Add fee");
  await change("Name", "Parking", document.querySelector("dialog"));
  await updateScreen({
    days: wrapperProps.days.map((day) => ({ ...day, status: "scheduled" })),
  });
  assert.match(container.textContent, /Your unsaved changes were not saved/);
});

test("a removed day cannot be saved while the reload is pending or failed", async () => {
  await renderScreen();
  await add("fee", "Transport", "500");
  await click("Add fee");
  await change("Name", "Parking", document.querySelector("dialog"));
  let release;
  scenario = {
    holdPrepare: new Promise((resolve) => (release = resolve)),
    prepareStatus: 503,
  };
  const [first, second] = wrapperProps.days;
  await updateScreen({ days: [second] });

  const check = () => {
    assert.equal(document.querySelectorAll("dialog").length, 0);
    assert.match(container.textContent, /can no longer be quoted/);
    assert.doesNotMatch(container.textContent, /Transport/);
  };

  check();
  release();
  await settle();
  assert.match(container.textContent, /Prepare down/);
  check();
  await click("Save draft");
  assert.equal(
    posts("/draft").some(
      ({ body }) => JSON.parse(body).eventDayId === first.id,
    ),
    false,
  );
});

test("edits on a loaded day stay reachable when its neighbours change", async () => {
  await renderScreen();

  const tab = (index) => container.querySelectorAll(".bq-tabs button")[index];

  await act(async () =>
    tab(1).dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  await add("fee", "Transport", "500");
  await act(async () =>
    tab(0).dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  scenario = { prepareStatus: 503 };
  await updateScreen({
    days: [
      { id: "day-0", date: "2099-07-07", status: "requested" },
      wrapperProps.days[1],
    ],
  });
  assert.match(container.textContent, /Prepare down/);
  assert.match(container.textContent, /Transport/);
  assert.equal(tab(0).disabled, true);
  await click("Save draft");
  assert.equal(lastDraft().eventDayId, "day-2");
});
