import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Composer, root, container, scenario;

const calls = [];

const originalFetch = globalThis.fetch;

const item = {
  id: "item-1",
  type: "service",
  packageId: null,
  venueId: null,
  serviceId: "service-1",
  name: "DJ",
  description: null,
  fixedPriceMinor: null,
  hourlyRateMinor: 20000,
  includedHours: null,
  totalHours: 3,
  sortOrder: 0,
};

const offer = {
  id: "quote-1",
  eventDayId: "day-1",
  version: 1,
  updatedAt: "revision",
  status: "sent",
  totalAmountMinor: 3000000,
};

const review = {
  id: "review-1",
  quotationId: "quote-1",
  changeType: "venue",
  previousSnapshot: { name: "Hall A", fixedPricePesos: 15000 },
  currentSnapshot: { name: "Hall B", fixedPricePesos: 25000 },
  status: "pending",
};

const comparison = { eventDayId: "day-1", quotation: offer, reviews: [review] };

const preparation = {
  eventDayId: "day-1",
  bookingRequestId: "inquiry-1",
  expectedScopeRevision: "a".repeat(64),
  expectedPricingRevision: "b".repeat(64),
  expectedDayUpdatedAt: "day-revision",
  currentOffer: { id: "quote-1", updatedAt: "revision" },
  draft: null,
  items: [{ item, amountMinor: null, blockers: ["Price required"] }],
  blockers: ["Ready planning first"],
};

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

    if (new URL(String(url)).pathname.endsWith("/catalog"))
      return response({ items: [], nextCursor: null });

    if (options.method === "GET")
      return response(
        String(url).includes("comparison")
          ? (scenario.comparison ?? comparison)
          : { preparation: scenario.preparation ?? preparation },
      );

    if (String(url).endsWith("/draft"))
      return (
        scenario.draftResponse ??
        response({
          draft: {
            eventDayId: "day-1",
            revision: "draft-2",
            items: JSON.parse(options.body).items,
            terms: null,
            revisionReason: null,
          },
        })
      );

    if (String(url).endsWith("/keep"))
      return response({
        ...comparison,
        reviews: [{ ...review, status: "no_revision_needed" }],
      });

    if (String(url).endsWith("/send")) return scenario.sendResponse();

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

  const props = {
    bookingId: "inquiry-1",
    eventDayId: "day-1",
    organizerId: "org",
    currentOffer: offer,
    onCancel() {},
    onSent() {},
    onRefresh: async () => {},
    onOfferChanged() {},
    onBusyChange() {},
    ...overrides,
  };

  const rerender = (changes = {}) =>
    act(async () => {
      Object.assign(props, changes);
      root.render(React.createElement(Composer, props));
    });

  await rerender();

  return rerender;
}

function findButton(text, scope = container) {
  const button = [...scope.querySelectorAll("button")].find(
    (el) => el.textContent.trim() === text,
  );

  assert.ok(button, `missing ${text}`);

  return button;
}

async function click(text, scope = container) {
  const button = findButton(text, scope);
  assert.equal(button.disabled, false);
  await act(async () =>
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
}

async function change(label, value, scope = container) {
  const node = [...scope.querySelectorAll("label")].find(
    (el) => el.textContent.trim() === label,
  );

  assert.ok(node);
  const input = document.getElementById(node.htmlFor);
  const details = input.closest("details");

  if (details && !details.open)
    await act(async () => details.querySelector("summary").click());

  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  ).set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("draft saves despite readiness blocker and preserves null unknown price on rejection", async () => {
  await render();
  scenario.draftResponse = response({ error: "DJ: fixed price required" }, 400);
  await click("Save draft");
  const first = JSON.parse(calls.at(-1).body);
  assert.equal(first.eventDayId, "day-1");
  assert.equal(first.items[0].fixedPriceMinor, null);
  assert.match(container.textContent, /DJ: fixed price required/);
  await change("Fixed price (PHP)", "50.25");
  scenario.draftResponse = undefined;
  await click("Save draft");
  assert.equal(JSON.parse(calls.at(-1).body).items[0].fixedPriceMinor, 5025);
  assert.match(container.textContent, /Draft saved/);
});
test("keep submits pending review and comparison shows labeled venue changes", async () => {
  await render();
  const table = container.querySelector('[aria-label="Quotation changes"]');
  assert.deepEqual(
    [...table.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Change", "Before", "After"],
  );
  const [venue, price] = table.querySelectorAll("tbody tr");
  assert.deepEqual(
    [...venue.cells].map((cell) => cell.textContent),
    ["Venue", "Hall A", "Hall B"],
  );
  assert.match(price.textContent, /Venue price difference \+₱10,000/);
  assert.equal(table.querySelector("pre"), null);
  await click("Keep current quote");
  assert.deepEqual(JSON.parse(calls.at(-1).body), {
    eventDayId: "day-1",
    quotationId: "quote-1",
    expectedQuotationUpdatedAt: "revision",
    expectedPendingReviewIds: ["review-1"],
  });
  assert.match(container.textContent, /Current quote kept/);
});

test("added and removed services identify the service on each changed detail", async () => {
  await render({
    comparison: {
      ...comparison,
      reviews: [
        {
          ...review,
          changeType: "service",
          previousSnapshot: {},
          currentSnapshot: { name: "Interpreter", requestedHours: 2 },
        },
        {
          ...review,
          id: "review-2",
          changeType: "service",
          previousSnapshot: { name: "Photographer", requestedHours: 3 },
          currentSnapshot: {},
        },
      ],
    },
  });
  const groups = container.querySelectorAll(".quotation-change-table tbody");

  const subjects = [...groups].map(
    (group) => group.querySelector("th small").textContent,
  );

  assert.deepEqual(subjects, ["Interpreter", "Photographer"]);
});

test("leaving a day with edits requires a decision and only proceeds after a successful save", async () => {
  const draftNavigationRef = React.createRef();
  let departures = 0;

  const requestLeave = () =>
    act(async () =>
      draftNavigationRef.current.requestLeave(() => departures++),
    );

  await render(
    {},
    {
      draftNavigationRef,
      inquiryQuote: {
        arrangementEditor: true,
        booking: { eventDays: [], timeZone: "Asia/Manila" },
      },
    },
  );
  await change("Terms", "Revised payment terms");
  await requestLeave();
  let dialog = document.querySelector("dialog");

  assert.equal(departures, 0);
  assert.equal(document.activeElement, findButton("Keep editing", dialog));
  await click("Keep editing", dialog);
  assert.equal(document.querySelector("dialog"), null);
  assert.match(
    container.querySelector("textarea").value,
    /Revised payment terms/,
  );

  await requestLeave();
  dialog = document.querySelector("dialog");
  scenario.draftResponse = response({ error: "Try again" }, 503);
  await click("Save draft and continue", dialog);
  assert.equal(departures, 0);
  assert.match(dialog.querySelector('[role="alert"]').textContent, /Try again/);
  scenario.draftResponse = undefined;
  await click("Save draft and continue", dialog);
  assert.equal(departures, 1);
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(JSON.parse(calls.at(-1).body).terms, "Revised payment terms");
});

test("discarding quotation edits restores the saved or prepared values", async () => {
  const draftNavigationRef = React.createRef();
  let departures = 0;

  await render(
    {},
    {
      draftNavigationRef,
      inquiryQuote: {
        arrangementEditor: true,
        booking: { eventDays: [], timeZone: "Asia/Manila" },
      },
    },
  );
  await change("Terms", "Unsaved payment terms");
  await click("Discard edits");
  await click("Discard edits", document.querySelector("dialog"));
  assert.equal(container.querySelector("textarea").value, "");
  assert.equal(findButton("Discard edits").disabled, true);
  await act(async () =>
    draftNavigationRef.current.requestLeave(() => departures++),
  );
  assert.equal(departures, 1);
  assert.ok(calls.every((request) => request.method === "GET"));
});

test("invalid prices identify the exact charge even when fee names match", async () => {
  await render();
  await click("Add fee");
  await click("Add fee");
  const editors = container.querySelectorAll(".quotation-inline-editor");
  const secondFee = editors[2];

  await change("Fixed price (PHP)", "invalid", secondFee);
  await click("Save draft");
  const invalidFields = container.querySelectorAll('[aria-invalid="true"]');

  assert.equal(invalidFields.length, 1);
  assert.ok(secondFee.contains(invalidFields[0]));
  const description = document.getElementById(
    invalidFields[0].getAttribute("aria-describedby"),
  );

  assert.match(description.textContent, /enter a non-negative amount/);
  assert.ok(calls.every((request) => request.method === "GET"));
});
test("uncertain send retries the same request ID and retains review evidence", async () => {
  await render();
  scenario.sendResponse = () => response({ error: "Try again" }, 503);
  await click("Send");
  const first = JSON.parse(calls.at(-1).body);
  await click("Send");
  const second = JSON.parse(calls.at(-1).body);
  assert.equal(second.requestId, first.requestId);
  assert.deepEqual(second.expectedPendingReviewIds, ["review-1"]);
  assert.match(container.textContent, /Try again/);
});
test("stale draft retains the edits until the organizer chooses to refresh", async () => {
  await render();
  await change("Fixed price (PHP)", "725.00");
  scenario.draftResponse = response({ error: "Draft changed" }, 409);
  await click("Save draft");
  assert.match(container.textContent, /Draft changed/);
  assert.ok(
    [...container.querySelectorAll("input")].some(
      (input) => input.value === "725.00",
    ),
  );
  assert.match(container.textContent, /Refresh quotation and discard edits/);
  assert.equal(
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Send",
    ).disabled,
    true,
  );
});

test("new daily fee uses a stable input ID across an uncertain send retry", async () => {
  await render();
  await click("Add fee");
  scenario.sendResponse = () => response({ error: "Try again" }, 503);
  await click("Send");
  const first = JSON.parse(calls.at(-1).body);
  await click("Send");
  const second = JSON.parse(calls.at(-1).body);
  assert.equal(first.eventDayId, "day-1");
  assert.equal(first.items[1].type, "fee");
  assert.equal(first.items[1].fixedPriceMinor, null);
  assert.equal(first.items[1].id, second.items[1].id);
});
test("successful replacement sends the supplied review IDs for the selected day", async () => {
  await render(
    {},
    {
      inquiryQuote: {
        arrangementEditor: true,
        booking: { eventDays: [], timeZone: "Asia/Manila" },
      },
    },
  );
  const status = container.querySelector(".quotation-status");

  assert.equal(status.textContent, "");
  scenario.sendResponse = () =>
    response({ quotation: { ...offer, id: "quote-2", version: 2 } });
  await click("Send");
  const request = JSON.parse(calls.at(-1).body);
  assert.equal(request.eventDayId, "day-1");
  assert.deepEqual(request.expectedPendingReviewIds, ["review-1"]);
  assert.equal(request.currentOffer.id, "quote-1");
  assert.equal(status, container.querySelector(".quotation-status"));
  assert.equal(status.textContent, "Quotation version 2 sent.");
});
test("a saved draft never displays an estimate for different prepared prices", async () => {
  const drafted = { ...item, fixedPriceMinor: 10000 };
  await render({
    preparation: {
      ...preparation,
      items: [{ item, amountMinor: 99999, blockers: [] }],
      draft: {
        eventDayId: "day-1",
        revision: "draft-1",
        terms: null,
        revisionReason: null,
        items: [drafted],
      },
    },
  });
  assert.doesNotMatch(container.textContent, /Server estimate/);
  assert.match(
    container.textContent,
    /Amounts will be calculated by the server/,
  );
});

test("reopening a draft lets the organizer explicitly update changed selections", async () => {
  const oldVenue = {
    ...item,
    id: "old-venue-row",
    type: "venue",
    venueId: "venue-1",
    serviceId: null,
    name: "Garden Pavilion",
    fixedPriceMinor: 150000,
    hourlyRateMinor: null,
    totalHours: null,
  };
  const newVenue = {
    ...oldVenue,
    id: "new-venue-row",
    venueId: "venue-2",
    name: "Main Ballroom",
    fixedPriceMinor: 250000,
  };
  const packageItem = {
    ...newVenue,
    id: "package-row",
    type: "package",
    venueId: null,
    packageId: "package-1",
    name: "Reception package",
  };
  const removedService = {
    ...item,
    id: "service-row-2",
    serviceId: "service-2",
    name: "Photo booth",
  };
  const retainedService = {
    ...item,
    id: "saved-dj-row",
    fixedPriceMinor: 40000,
    totalHours: 5,
  };
  const fee = {
    ...oldVenue,
    id: "fee-row",
    type: "fee",
    venueId: null,
    name: "Cleanup fee",
    fixedPriceMinor: 45000,
  };
  const discount = {
    ...fee,
    id: "discount-row",
    type: "discount",
    name: "Repeat customer discount",
    fixedPriceMinor: 5000,
  };
  const draft = {
    eventDayId: "day-1",
    revision: "draft-1",
    terms: "Deposit secures the booking",
    revisionReason: "Venue and package changed",
    items: [oldVenue, retainedService, removedService, fee, discount],
  };
  await render({
    preparation: {
      ...preparation,
      draft,
      items: [packageItem, newVenue, { ...item, name: "Reception DJ" }].map(
        (item) => ({ item, amountMinor: null, blockers: [] }),
      ),
    },
  });

  assert.match(
    container.textContent,
    /Remove draft charges for Garden Pavilion, Photo booth/,
  );
  assert.match(
    container.textContent,
    /Add current charges for Reception package, Main Ballroom/,
  );
  assert.equal(findButton("Save draft").disabled, true);
  assert.equal(findButton("Send").disabled, true);

  await click("Update draft items");
  assert.doesNotMatch(container.textContent, /Garden Pavilion|Photo booth/);
  assert.match(container.textContent, /Review prices and hours/);
  assert.equal(calls.filter(({ method }) => method !== "GET").length, 0);

  scenario.draftResponse = response({ error: "Temporary failure" }, 503);
  await click("Save draft");
  assert.match(container.textContent, /Temporary failure/);
  const payload = JSON.parse(calls.at(-1).body);
  assert.equal(payload.expectedDraftRevision, draft.revision);
  assert.equal(payload.terms, draft.terms);
  assert.equal(payload.revisionReason, draft.revisionReason);
  assert.deepEqual(
    payload.items,
    [
      packageItem,
      newVenue,
      { ...retainedService, name: "Reception DJ" },
      fee,
      discount,
    ].map((item, sortOrder) => ({ ...item, sortOrder })),
  );

  scenario.draftResponse = undefined;
  await click("Save draft");
  assert.deepEqual(JSON.parse(calls.at(-1).body), payload);
  scenario.sendResponse = () =>
    response({ quotation: { ...offer, id: "quote-2", version: 2 } });
  await click("Send");
  const sendPayload = JSON.parse(calls.at(-1).body);
  assert.equal(sendPayload.expectedDraftRevision, "draft-2");
  assert.deepEqual(sendPayload.items, payload.items);
  assert.deepEqual(sendPayload.expectedPendingReviewIds, ["review-1"]);
});

for (const surface of ["organizer", "admin"]) {
  test(`${surface} composer rechecks only the selected day after planning changes`, async () => {
    const before = "2026-12-18T00:00:00.000Z";
    const after = "2026-12-18T00:00:01.000Z";

    const quoteContext = (selectedUpdate, otherUpdate) =>
      surface === "organizer"
        ? {
            booking: {
              eventDays: [
                { id: "day-1", updatedAt: selectedUpdate },
                { id: "day-2", updatedAt: otherUpdate },
              ],
            },
          }
        : undefined;

    const rerender = await render(
      {
        preparation: {
          ...preparation,
          expectedDayUpdatedAt: "2026-12-18T00:00:00.000123Z",
        },
        sendResponse: () => response({ error: "Try again" }, 503),
      },
      {
        inquiryQuote: quoteContext(before, before),
        bookingRevision: before,
        planningRevision: surface === "organizer" ? 1 : undefined,
      },
    );

    await change("Fixed price (PHP)", "725.00");
    await rerender({
      inquiryQuote: quoteContext(before, after),
      bookingRevision: after,
      planningRevision: surface === "organizer" ? 2 : undefined,
      currentOffer: { ...offer },
    });
    assert.match(calls.at(-1).url, /\/prepare\?eventDayId=day-1$/);
    await click("Send");
    const payload = JSON.parse(calls.at(-1).body);
    assert.equal(payload.items[0].fixedPriceMinor, 72500);
    assert.equal(payload.expectedDayUpdatedAt, "2026-12-18T00:00:00.000123Z");

    scenario.preparation = {
      ...preparation,
      expectedDayUpdatedAt: "2026-12-18T00:00:01.000123Z",
    };
    await rerender({
      inquiryQuote: quoteContext(after, after),
      bookingRevision: "2026-12-18T00:00:02.000Z",
      planningRevision: surface === "organizer" ? 3 : undefined,
    });
    assert.equal(findButton("Send").disabled, true);
    assert.equal(findButton("Save draft").disabled, true);
    assert.match(container.textContent, /Refresh quotation and discard edits/);
    assert.equal(container.querySelector("input").value, "725.00");

    await click("Refresh quotation and discard edits");
    assert.equal(findButton("Send").disabled, false);
  });
}
