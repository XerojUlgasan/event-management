import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Composer, root, container, scenario;
let refreshQuotationDay, resolveQuotationDayAdjustmentConflict;

const calls = [];

const originalFetch = globalThis.fetch;

const days = [
  { id: "day-1", date: "2099-07-08", status: "scheduled" },
  { id: "day-2", date: "2099-07-09", status: "requested" },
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
    agreedAmountMinor: day === "day-1" ? 110000 : null,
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
      if (path.pathname.endsWith("/workflow")) {
        if (scenario.workflowUnavailable)
          return response(
            { error: "Planning is temporarily unavailable" },
            503,
          );

        return response(
          scenario.workflow ?? {
            days: scenario.bookingDays,
            dayDecisions: [
              { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
            ],
          },
        );
      }

      if (path.pathname.endsWith("/comparison"))
        return response(
          scenario.comparisons?.[path.searchParams.get("eventDayId")] ?? null,
        );

      const day = path.searchParams.get("eventDayId");

      const existing = scenario.preparations?.[day] ?? preparation(day);
      const draft = scenario.saved.get(day) ?? existing.draft;

      return response({
        preparation: {
          ...existing,
          draft:
            draft && existing.draftNeedsRefresh
              ? { ...draft, reviewedAt: null }
              : draft,
        },
      });
    }

    if (path.pathname.endsWith("/draft")) {
      const body = JSON.parse(options.body);

      if (scenario.removedDay === body.eventDayId)
        return response({ error: "Event day not found" }, 404);

      if (scenario.closedDay === body.eventDayId)
        return response(
          { error: "This event day is closed for quotation" },
          409,
        );

      if (scenario.draftStatus)
        return response({ error: "Draft changed" }, scenario.draftStatus);

      if (scenario.failDay === body.eventDayId)
        return response({ error: "Try again" }, 503);

      const existing =
        scenario.saved.get(body.eventDayId) ??
        scenario.preparations?.[body.eventDayId]?.draft;

      if (scenario.modelPersistedIds) {
        const latest =
          scenario.preparations?.[body.eventDayId] ??
          preparation(body.eventDayId);

        if (
          body.expectedScopeRevision !== latest.expectedScopeRevision ||
          body.expectedPricingRevision !== latest.expectedPricingRevision ||
          body.expectedDayUpdatedAt !== latest.expectedDayUpdatedAt ||
          body.expectedDraftRevision !== (existing?.revision ?? null)
        )
          return response({ error: "Draft changed" }, 409);
      }

      assert.equal(body.expectedDraftRevision, existing?.revision ?? null);

      const draft = {
        eventDayId: body.eventDayId,
        revision: `draft-${body.eventDayId}-${posts("/draft").length}`,
        reviewedAt: body.reviewed ? "2026-12-21T00:00:00Z" : null,
        items: scenario.modelPersistedIds
          ? body.items.map((line) => ({
              ...line,
              id: existing?.items.some(({ id }) => id === line.id)
                ? line.id
                : crypto.randomUUID(),
              part: line.part ?? (line.serviceId ? "base" : null),
              addonId: line.addonId ?? null,
              quantity: line.quantity ?? 1,
              unitPriceMinor: line.unitPriceMinor ?? line.fixedPriceMinor,
            }))
          : body.items,
        revisionReason: body.revisionReason,
      };

      if (scenario.modelPersistedIds)
        draft.adjustmentInputIds = Object.fromEntries(
          draft.items.flatMap(({ id, type }, index) => {
            if (type !== "fee" && type !== "discount") return [];

            return [
              [id, existing?.adjustmentInputIds?.[id] ?? body.items[index].id],
            ];
          }),
        );

      scenario.saved.set(body.eventDayId, draft);

      if (scenario.loseDay === body.eventDayId)
        throw new Error("Connection lost");

      return response({ draft });
    }

    if (path.pathname.endsWith("/send")) {
      if (scenario.sendChecksDayList) {
        const submitted = JSON.parse(options.body).days.map(
          ({ eventDayId }) => eventDayId,
        );

        const active = scenario.workflow.days
          .filter(
            ({ status }) => status === "requested" || status === "scheduled",
          )
          .map(({ id }) => id);

        if (
          submitted.length !== active.length ||
          active.some((id) => !submitted.includes(id))
        )
          return response(
            {
              error: "All active event days must be reviewed",
              code: "quotation_days_changed",
            },
            409,
          );

        return response({ quotation: { id: "fresh-quotation" } });
      }

      if (scenario.sendConflict) {
        const latest = scenario.saved.get("day-2");
        scenario.saved.set("day-2", {
          ...latest,
          revision: "latest-saved-revision",
          items: latest.items.map((line) =>
            line.name === "Transport"
              ? { ...line, fixedPriceMinor: 75000, unitPriceMinor: 75000 }
              : line,
          ),
        });

        return response(
          {
            code: "quotation_day_changed",
            resourceId: "day-2",
            error: "The event day changed. Review the latest plan.",
          },
          409,
        );
      }

      return response({ error: "Try again" }, 503);
    }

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
  ({ refreshQuotationDay, resolveQuotationDayAdjustmentConflict } =
    await server.ssrLoadModule(
      "/src/components/quotations/quotation-day-refresh.ts",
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
  scenario = {
    saved: new Map(),
    ...config,
    bookingDays: overrides.days ?? days,
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const props = {
    bookingId: "inquiry-1",
    organizerId: "org",
    days,
    referenceOffer: null,
    dayDecisions: [
      { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
    ],
    onSent() {},
    ...overrides,
  };

  const rerender = (next) =>
    act(async () =>
      root.render(React.createElement(Composer, { ...props, ...next })),
    );

  await rerender();

  return rerender;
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
    (el) =>
      el.querySelector("span")?.textContent.trim() === label ||
      el.textContent.trim() === label,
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

function dayButtons() {
  return container.querySelectorAll('[aria-label="Event days"] button');
}

test("fixed charges are read only; multiple fees and discounts can be edited, removed and restored", async () => {
  await render();
  assert.match(container.textContent, /From the event day/);
  assert.match(container.textContent, /DJ/);
  assert.equal(
    container.querySelectorAll(".quotation-composer-days input").length,
    0,
  );
  await add("fee", "Transport", "500");
  await add("fee", "Setup", "200");
  await add("discount", "Loyalty", "100");
  await click("Edit Setup");
  const dialog = document.querySelector("dialog");
  await change("Amount (₱)", "250", dialog);
  await click("Save", dialog);
  await click("Delete Transport");
  assert.ok(!container.querySelector('[aria-label="Delete Transport"]'));
  await click("Undo");
  assert.match(container.textContent, /Transport/);
  await click("Save draft");
  const payload = JSON.parse(posts("/draft")[0].body);
  assert.equal(payload.reviewed, false);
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
  assert.ok(button("Send quotation"));
});

test("one click saves both untouched days and sends once with fresh revisions", async () => {
  await render();
  assert.match(container.textContent, /Booking total · 2 days/);
  assert.match(container.textContent, /Day 1/);
  assert.match(container.textContent, /Day 2/);
  assert.equal(
    [...container.querySelectorAll("select")].find((element) =>
      element.closest("label").textContent.includes("Valid for"),
    ).value,
    "7",
  );
  const send = button("Send quotation");
  await act(async () => {
    send.click();
    send.click();
  });
  assert.equal(posts("/send").length, 1);
  assert.deepEqual(
    posts("/draft").map(({ body }) => {
      const draft = JSON.parse(body);

      return [draft.eventDayId, draft.reviewed];
    }),
    [
      ["day-1", true],
      ["day-2", true],
    ],
  );
  await click("Send quotation");
  assert.equal(posts("/draft").length, 2);

  const [first, second] = posts("/send").map((request) =>
    JSON.parse(request.body),
  );

  assert.equal(first.requestId, second.requestId);
  assert.deepEqual(
    first.days,
    days.map((day, index) => ({
      eventDayId: day.id,
      expectedDraftRevision: `draft-${day.id}-${index + 1}`,
      expectedPendingReviewIds: [],
    })),
  );
  assert.deepEqual(first.downPayment, { type: "percentage", value: 20 });
  assert.equal(first.expiryDays, 7);
  assert.match(container.textContent, /Try again/);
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
  await click("Save draft");
  assert.ok(button("Review latest day"));
  assert.match(container.textContent, /Transport/);
  assert.equal(
    JSON.parse(posts("/draft")[0].body).items.find(
      (row) => row.name === "Transport",
    ).fixedPriceMinor,
    50000,
  );
  scenario.draftStatus = undefined;
  await click("Review latest day");
  assert.match(container.textContent, /Transport/);
  assert.match(container.textContent, /Latest plan loaded/);
  await click("Save draft");
  assert.ok(button("Send quotation"));
});

test("a cancelled day reloads the send scope and keeps surviving edits after a failed reload", async () => {
  let sent = 0;
  await render(
    {
      sendChecksDayList: true,
      workflow: {
        days: [{ ...days[0], status: "cancelled" }, days[1]],
        dayDecisions: [
          { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
        ],
      },
    },
    { onSent: () => sent++ },
  );
  await click("Send quotation");
  assert.ok(button("Save draft").disabled);
  assert.ok(button("Send quotation").disabled);
  assert.ok(document.activeElement === button("Reload event days"));

  scenario.workflowUnavailable = true;
  await click("Reload event days");
  assert.match(container.textContent, /Planning is temporarily unavailable/);
  assert.equal(dayButtons().length, 2);
  assert.equal(posts("/send").length, 1);

  await click(dayButtons()[1].textContent.trim());
  await add("fee", "Transport", "500");
  scenario.workflowUnavailable = false;
  await click("Reload event days");
  assert.equal(dayButtons().length, 1);
  assert.match(container.textContent, /Transport/);
  await click("Send quotation");
  assert.equal(sent, 1);
  assert.deepEqual(
    JSON.parse(posts("/send")[1].body).days.map(({ eventDayId }) => eventDayId),
    ["day-2"],
  );
  assert.equal(scenario.saved.get("day-2").items.at(-1).fixedPriceMinor, 50000);
});

test("a new requested day appears on reload and uses its latest Planning decision", async () => {
  const opened = [];
  await render(
    {
      sendChecksDayList: true,
      workflow: {
        days: [...days, { id: "day-3", date: "2099-07-10", status: "requested" }],
        dayDecisions: [
          { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
        ],
      },
    },
    { onOpenPlanning: (id) => opened.push(id) },
  );
  await click("Send quotation");
  await click("Reload event days");
  assert.equal(dayButtons().length, 3);
  assert.match(container.textContent, /Decide on Jul 10 before sending/);
  assert.ok(button("Send quotation").disabled);
  assert.equal(posts("/send").length, 1);
  await click("Open Planning");
  assert.deepEqual(opened, ["day-3"]);
});

for (const timing of ["before", "after"]) {
  test(`a Planning update ${timing} reloading added days keeps the unsaved fee`, async () => {
    const original = days.map((day) => ({ ...day, status: "scheduled" }));

    const added = { id: "added", date: "2099-07-07", status: "requested" };
    const latest = [added, ...original];
    const rerender = await render(
      { draftStatus: 409, workflow: { days: latest, dayDecisions: [] } },
      { days: original },
    );

    await click(dayButtons()[1].textContent.trim());
    await add("fee", "Surviving staffing", "500");
    await click("Save draft");

    if (timing === "before") await rerender({ days: latest });

    await click("Reload event days");

    if (timing === "after") await rerender({ days: latest });

    assert.match(container.textContent, /Event days reloaded/);
    assert.ok(button("Edit Surviving staffing"));
    assert.ok(button("Send quotation").disabled);

    scenario.draftStatus = undefined;
    await click("Save draft");
    assert.deepEqual(
      scenario.saved
        .get(original[1].id)
        .items.filter(({ type }) => type === "fee")
        .map(({ name, fixedPriceMinor }) => ({ name, fixedPriceMinor })),
      [{ name: "Surviving staffing", fixedPriceMinor: 50000 }],
    );
  });
}

test("saving a closed day's draft offers booking-wide recovery and keeps other unsaved edits", async () => {
  await render({
    closedDay: "day-1",
    workflow: {
      days: [{ ...days[0], status: "cancelled" }, days[1]],
      dayDecisions: [
        { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
      ],
    },
  });
  await add("fee", "Cancelled day fee", "200");
  await click(dayButtons()[1].textContent.trim());
  await add("fee", "Surviving day fee", "500");

  await click("Save draft");
  assert.ok(button("Save draft").disabled);
  await click("Reload event days");
  assert.equal(dayButtons().length, 1);
  assert.match(container.textContent, /Surviving day fee/);
  assert.doesNotMatch(container.textContent, /Cancelled day fee/);
  await click("Save draft");
  assert.deepEqual(
    posts("/draft").map(({ body }) => JSON.parse(body).eventDayId),
    ["day-1", "day-2"],
  );
  assert.equal(posts("/send").length, 0);
});

for (const action of ["Save draft", "Send quotation"]) {
  test(`${action} reloads a removed requested day and keeps surviving edits`, async () => {
    const requested = { ...days[0], status: "requested" };

    const dayDecisions = [requested, days[1]].map(({ id }) => ({
      eventDayId: id,
      confirmedAt: "2026-12-21T00:00:00Z",
    }));

    const sent = [];

    await render(
      {
        removedDay: requested.id,
        sendChecksDayList: true,
        preparations: {
          [requested.id]: {
            ...preparation(requested.id),
            agreedAmountMinor: null,
          },
        },
        workflow: { days: [days[1]], dayDecisions: dayDecisions.slice(1) },
      },
      {
        days: [requested, days[1]],
        dayDecisions,
        onSent: (quote) => sent.push(quote),
      },
    );

    await add("fee", "Removed day fee", "200");
    await click(dayButtons()[1].textContent.trim());
    await add("fee", "Surviving day fee", "500");
    await click(action);

    assert.deepEqual(
      posts("/draft").map(({ body }) => JSON.parse(body).eventDayId),
      [requested.id],
    );
    assert.ok(document.activeElement === button("Reload event days"));
    assert.ok(button("Save draft").disabled);
    assert.ok(button("Send quotation").disabled);
    assert.equal(posts("/send").length, 0);
    await click("Reload event days");

    assert.equal(dayButtons().length, 1);
    assert.match(container.textContent, /Surviving day fee/);
    assert.doesNotMatch(container.textContent, /Removed day fee/);
    await click(action);

    assert.deepEqual(
      posts("/draft").map(({ body }) => JSON.parse(body).eventDayId),
      [requested.id, days[1].id],
    );
    assert.equal(
      scenario.saved.get(days[1].id).items.at(-1).fixedPriceMinor,
      50000,
    );
    assert.equal(sent.length, action === "Send quotation" ? 1 : 0);
  });
}

test("a draft 404 keeps its inline error when the day list is unchanged", async () => {
  await render({ draftStatus: 404 });
  await add("fee", "Transport", "500");
  await click("Save draft");

  assert.match(container.textContent, /Could not save.*Draft changed/);
  assert.match(container.textContent, /Transport/);
  assert.doesNotMatch(container.textContent, /Reload event days/);
  assert.ok(!button("Save draft").disabled);
});

test("send conflict refresh shows local and saved adjustment choices", async () => {
  await render({ sendConflict: true }, { days: [days[1]] });
  await add("fee", "Transport", "500");
  await click("Send quotation");
  assert.ok(button("Review latest day"));

  await click("Edit Transport");
  const dialog = document.querySelector("dialog");
  await change("Amount (₱)", "600", dialog);
  await click("Save", dialog);
  await click("Review latest day");

  const choices = [...container.querySelectorAll("button")].filter((el) =>
    /^(Keep my|Use saved)/.test(el.textContent.trim()),
  );

  assert.equal(choices.length, 2);
  assert.match(choices[0].textContent, /Keep my/);
  assert.match(choices[1].textContent, /Use saved/);
  await click(choices[1].textContent.trim());
  assert.match(container.textContent, /Transport/);
  assert.doesNotMatch(container.textContent, /Choose which adjustments to keep/);
});

function refreshPreparation(dayId, items, unchangedExtraKeys = [], draft = null) {
  return {
    bookingRequestId: "booking-1",
    eventDayId: dayId,
    items: items.map((item) => ({ item, amountMinor: item.fixedPriceMinor, blockers: [] })),
    unchangedExtraKeys,
    draft,
  };
}

test("day refresh merges adjustment additions and reports conflicting edits and removals", () => {
  const base = { ...item, id: "base", fixedPriceMinor: 100000 };
  const fee = { id: "fee-1", type: "fee", name: "Transport", fixedPriceMinor: 10000, sortOrder: 1 };
  const localFee = { ...fee, fixedPriceMinor: 15000 };
  const savedFee = { ...fee, fixedPriceMinor: 20000 };
  const savedAddition = { id: "fee-2", type: "fee", name: "Setup", fixedPriceMinor: 5000, sortOrder: 2 };
  const before = refreshPreparation("day-1", [base]);
  const after = refreshPreparation("day-1", [{ ...base, fixedPriceMinor: 110000 }]);
  const result = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: after,
    initialItems: [base, fee],
    currentItems: [base, localFee],
    latestItems: [{ ...base, fixedPriceMinor: 110000 }, savedFee, savedAddition],
  });

  assert.equal(result.items[0].fixedPriceMinor, 110000);
  assert.equal(result.items.find((line) => line.id === "fee-1").fixedPriceMinor, 15000);
  assert.ok(result.items.some((line) => line.id === "fee-2"));
  assert.deepEqual(result.conflicts, [{ id: "fee-1", local: localFee, saved: savedFee }]);

  const savedChoice = resolveQuotationDayAdjustmentConflict(result.items, result.conflicts[0], "saved");
  assert.equal(savedChoice.find((line) => line.id === "fee-1").fixedPriceMinor, 20000);
  assert.ok(savedChoice.some((line) => line.id === "fee-2"));
});

test("day refresh ignores adjustment order-only changes", () => {
  const base = { ...item, id: "base" };
  const fee = { id: "fee-1", type: "fee", name: "Transport", fixedPriceMinor: 10000, sortOrder: 1 };
  const before = refreshPreparation("day-1", [base]);
  const after = refreshPreparation("day-1", [base]);
  const result = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: after,
    initialItems: [base, fee],
    currentItems: [base, { ...fee, sortOrder: 4 }],
    latestItems: [base, { ...fee, sortOrder: 8 }],
  });

  assert.equal(result.conflicts.length, 0);
  assert.equal(result.items.find((line) => line.id === "fee-1").fixedPriceMinor, 10000);
});

test("issued adjustment origin merges remote draft row IDs without duplicates", () => {
  const base = { ...item, id: "base" };
  const issued = {
    id: "issued-fee",
    type: "fee",
    name: "Transport",
    fixedPriceMinor: 10000,
    sortOrder: 1,
  };
  const local = { ...issued, fixedPriceMinor: 15000 };
  const saved = { ...issued, id: "draft-fee-remote", fixedPriceMinor: 20000 };
  const previous = refreshPreparation("day-1", [base]);
  const latest = refreshPreparation("day-1", [base], [], {
    items: [base, saved],
    adjustmentOrigins: { "draft-fee-remote": "issued-fee" },
  });
  const result = refreshQuotationDay({
    previousPreparation: previous,
    latestPreparation: latest,
    initialItems: [base, issued],
    currentItems: [base, local],
    latestItems: latest.draft.items,
  });

  assert.equal(result.items.filter((line) => line.type === "fee").length, 1);
  assert.equal(result.items.find((line) => line.type === "fee").id, "draft-fee-remote");
  assert.equal(result.items.find((line) => line.type === "fee").fixedPriceMinor, 15000);
  assert.equal(result.conflicts[0].id, "draft-fee-remote");
  assert.equal(result.conflicts[0].local.id, "draft-fee-remote");
  assert.equal(result.conflicts[0].saved.id, "draft-fee-remote");
});

test("day refresh keeps removal visible when saved side edited same adjustment", () => {
  const base = { ...item, id: "base" };
  const fee = { id: "fee-1", type: "fee", name: "Transport", fixedPriceMinor: 10000, sortOrder: 1 };
  const savedFee = { ...fee, fixedPriceMinor: 15000 };
  const before = refreshPreparation("day-1", [base]);
  const after = refreshPreparation("day-1", [base]);
  const result = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: after,
    initialItems: [base, fee],
    currentItems: [base],
    latestItems: [base, savedFee],
  });

  assert.ok(!result.items.some((line) => line.id === "fee-1"));
  assert.equal(result.conflicts[0].local, null);
  assert.equal(result.conflicts[0].saved.fixedPriceMinor, 15000);
  assert.ok(!resolveQuotationDayAdjustmentConflict(result.items, result.conflicts[0], "local").some((line) => line.id === "fee-1"));
  assert.equal(resolveQuotationDayAdjustmentConflict(result.items, result.conflicts[0], "saved").find((line) => line.id === "fee-1").fixedPriceMinor, 15000);
});

test("day refresh preserves unchanged manual extras, prefers saved edits, and uses fresh changed rates", () => {
  const base = { ...item, id: "base" };
  const rawExtra = {
    ...item,
    id: "service-hours",
    type: "service",
    serviceId: "service-1",
    part: "hours",
    quantity: 2,
    unitPriceMinor: 5000,
    fixedPriceMinor: 10000,
  };
  const manual = { ...rawExtra, fixedPriceMinor: 12000 };
  const saved = { ...rawExtra, fixedPriceMinor: 13000 };
  const before = refreshPreparation("day-1", [base, rawExtra]);
  const same = refreshPreparation("day-1", [base, rawExtra]);
  const preserved = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: same,
    initialItems: [base, manual],
    currentItems: [base, manual],
  });
  assert.equal(preserved.items.find((line) => line.id === "service-hours").fixedPriceMinor, 12000);

  const savedEdit = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: { ...same, draft: { items: [base, saved] } },
    initialItems: [base, manual],
    currentItems: [base, manual],
  });
  assert.equal(savedEdit.items.find((line) => line.id === "service-hours").fixedPriceMinor, 13000);

  const repriced = { ...rawExtra, quantity: 3, unitPriceMinor: 7000, fixedPriceMinor: 21000 };
  const changed = refreshQuotationDay({
    previousPreparation: before,
    latestPreparation: refreshPreparation("day-1", [base, repriced], ["service-hours"]),
    initialItems: [base, manual],
    currentItems: [base, manual],
  });
  assert.equal(changed.items.find((line) => line.id === "service-hours").fixedPriceMinor, 21000);
  assert.equal(changed.conflicts.length, 0);

  const addon = { ...rawExtra, id: "pinned-item", part: "item", addonId: "addon-1", fixedPriceMinor: 5000 };
  const pinned = refreshQuotationDay({
    previousPreparation: refreshPreparation("day-1", [base, addon]),
    latestPreparation: refreshPreparation("day-1", [base, addon]),
    initialItems: [base, { ...addon, fixedPriceMinor: 9000 }],
    currentItems: [base, { ...addon, fixedPriceMinor: 9000 }],
  });
  assert.equal(pinned.items.find((line) => line.id === "pinned-item").fixedPriceMinor, 5000);
});

test("changed day requires its own revision reason and sends pending review IDs", async () => {
  const previous = {
    ...item,
    id: "previous",
    fixedPriceMinor: 110000,
    amountMinor: 110000,
  };
  const currentOffer = {
    id: "booking-quote",
    downPaymentMinor: null,
    expiryDays: 7,
    days: [{ eventDayId: "day-2", items: [previous] }],
  };
  const comparison = { reviews: [{ id: "review-1", status: "pending" }] };
  await render(
    { comparisons: { "day-2": comparison } },
    { referenceOffer: currentOffer },
  );
  await click("Send quotation");
  assert.match(container.textContent, /Enter a reason/);
  assert.equal(posts("/draft").length, 0);
  assert.equal(posts("/send").length, 0);
  assert.ok(
    document.activeElement ===
      container.querySelector('textarea[aria-invalid="true"]'),
  );
  assert.match(container.textContent, /Day 2 subtotal/);
  await change("Reason for this day’s revision", "Venue changed");
  await click("Send quotation");
  assert.equal(
    JSON.parse(posts("/draft")[1].body).revisionReason,
    "Venue changed",
  );
  assert.deepEqual(
    JSON.parse(posts("/send")[0].body).days[1].expectedPendingReviewIds,
    ["review-1"],
  );
});

test("show agreed pricing and block send if a requested day is undecided", async () => {
  let opened;
  await render(
    {},
    {
      dayDecisions: [],
      onOpenPlanning: (id) => {
        opened = id;
      },
    },
  );
  assert.match(container.textContent, /Scheduled · agreed ₱1,100/);
  assert.match(container.textContent, /₱1,100 → ₱1,200/);
  assert.match(container.textContent, /Decide on Jul 9 before sending/);
  await click("Open Planning");
  assert.equal(opened, "day-2");
  assert.ok(button("Send quotation").disabled);
  assert.equal(posts("/send").length, 0);
});

test("scheduled pricing prefill keeps agreed fees and discounts exactly once", async () => {
  const fee = {
    ...item,
    id: "fee",
    name: "Delivery",
    type: "fee",
    serviceId: null,
    totalHours: null,
    fixedPriceMinor: 5000,
  };
  const discount = {
    ...fee,
    id: "discount",
    name: "Loyalty",
    type: "discount",
    fixedPriceMinor: 1000,
  };
  const scheduled = preparation("day-1");
  scheduled.items.push(
    ...[fee, discount].map((item, index) => ({
      item: { ...item, sortOrder: index + 1 },
      amountMinor: item.fixedPriceMinor,
      blockers: [],
    })),
  );

  const currentOffer = {
    id: "booking-quote",
    expiryDays: 7,
    downPaymentMinor: null,
    days: [
      {
        eventDayId: "day-1",
        items: scheduled.items.map(({ item, amountMinor }) => ({
          ...item,
          amountMinor,
        })),
      },
    ],
  };

  await render(
    { preparations: { "day-1": scheduled } },
    { referenceOffer: currentOffer, days: [days[0]] },
  );
  assert.equal(
    container.querySelectorAll('[aria-label="Edit Delivery"]').length,
    1,
  );
  assert.equal(
    container.querySelectorAll('[aria-label="Edit Loyalty"]').length,
    1,
  );
  await click("Send quotation");
  assert.equal(posts("/draft").length, 1);
  assert.deepEqual(
    JSON.parse(posts("/draft")[0].body).items.map(({ type }) => type),
    ["service", "fee", "discount"],
  );
});

test("replacing an outdated quote keeps proposed adjustments alongside the agreed scheduled price", async () => {
  const scheduled = preparation("day-1");
  const transport = {
    ...item,
    id: "transport",
    name: "Transport",
    type: "fee",
    serviceId: null,
    totalHours: null,
    fixedPriceMinor: 5000,
    amountMinor: 5000,
    sortOrder: 1,
  };

  const referenceOffer = {
    id: "booking-quote",
    status: "outdated",
    expiryDays: 7,
    downPaymentMinor: null,
    days: [
      {
        eventDayId: "day-1",
        items: [
          ...scheduled.items.map(({ item, amountMinor }) => ({
            ...item,
            amountMinor,
          })),
          transport,
        ],
      },
    ],
  };

  await render(
    { preparations: { "day-1": scheduled } },
    { referenceOffer, days: [days[0]] },
  );
  assert.match(container.textContent, /Scheduled · agreed ₱1,100/);
  assert.match(container.textContent, /₱1,100 → ₱1,250/);
  assert.equal(
    container.querySelectorAll('[aria-label="Edit Transport"]').length,
    1,
  );
  await click("Send quotation");
  assert.deepEqual(
    JSON.parse(posts("/draft")[0].body).items.map(({ type }) => type),
    ["service", "fee"],
  );
});

test("reopening a saved move-day draft preserves its lines and total when agreed pricing is prefilled", async () => {
  const moved = preparation("day-1");
  const agreedFee = {
    id: "fee",
    name: "Agreed delivery",
    type: "fee",
    fixedPriceMinor: 5000,
    sortOrder: 1,
  };
  moved.items.push({ item: agreedFee, amountMinor: 5000, blockers: [] });
  const movedDay = { ...days[0], status: "scheduled" };
  const props = { days: [movedDay] };
  const config = { preparations: { [movedDay.id]: moved } };

  const totalText = () =>
    container.querySelector(".quotation-send-summary .booking-summary-total")
      .textContent;

  await render(config, props);
  await click("Delete Agreed delivery");
  await add("fee", "Revised delivery", "91.25");
  const savedTotal = totalText();
  assert.equal(savedTotal, "₱1,291.25");
  await click("Save draft");
  const saved = JSON.parse(posts("/draft").at(-1).body);

  await act(async () => root.unmount());
  container.remove();

  // The server still returns the agreed prefill. It can also contain a newly
  // resolved catalog price, while the draft retains its own exact scope.
  moved.items[0].item = { ...moved.items[0].item, fixedPriceMinor: 200000 };
  moved.draft = { ...saved, revision: "saved-move", reviewedAt: null };
  await render(config, props);

  assert.equal(totalText(), savedTotal);
  assert.equal(
    container.querySelectorAll('[aria-label="Edit Revised delivery"]').length,
    1,
  );
  assert.ok(!container.querySelector('[aria-label="Edit Agreed delivery"]'));
  const writes = posts("/draft").length;
  await click("Save draft");
  assert.equal(posts("/draft").length, writes);
  await click("Send quotation");
  assert.deepEqual(JSON.parse(posts("/draft").at(-1).body).items, saved.items);
});

test("the whole-booking draft keeps each day's fixed arrangements and adjustments separate", async () => {
  const packageLine = {
    ...item,
    id: "package",
    name: "Garden package",
    type: "package",
    packageId: "garden",
    serviceId: null,
    totalHours: null,
    fixedPriceMinor: 200000,
  };
  const venueLine = {
    ...item,
    id: "venue",
    name: "Reception hall",
    type: "venue",
    venueId: "hall",
    serviceId: null,
    totalHours: null,
    fixedPriceMinor: 100000,
  };
  const first = preparation("day-1");
  const second = preparation("day-2");
  first.items = [{ item: packageLine, amountMinor: 200000, blockers: [] }];
  second.items.push({ item: venueLine, amountMinor: 100000, blockers: [] });
  await render({ preparations: { "day-1": first, "day-2": second } });

  assert.match(container.textContent, /Garden package/);
  assert.doesNotMatch(container.textContent, /Reception hall/);
  await add("fee", "Garden delivery", "100.75");
  await act(async () =>
    container.querySelectorAll(".bq-tabs button")[1].click(),
  );
  assert.match(container.textContent, /Reception hall/);
  assert.match(container.textContent, /3 hours/);
  assert.doesNotMatch(container.textContent, /Garden delivery/);
  await add("discount", "Hall rebate", "100.75");
  await click("Save draft");

  const drafts = posts("/draft").map(({ body }) => JSON.parse(body));

  assert.deepEqual(
    drafts.map(({ eventDayId, items }) => [
      eventDayId,
      items.map(({ name, fixedPriceMinor }) => [name, fixedPriceMinor]),
    ]),
    [
      [
        "day-1",
        [
          ["Garden package", 200000],
          ["Garden delivery", 10075],
        ],
      ],
      [
        "day-2",
        [
          ["DJ", 120000],
          ["Reception hall", 100000],
          ["Hall rebate", 10075],
        ],
      ],
    ],
  );
  assert.equal(
    container.querySelector(".quotation-send-summary .booking-summary-total")
      .textContent,
    "₱4,200",
  );
  assert.ok(drafts.every(({ reviewed }) => !reviewed));
  assert.equal(posts("/send").length, 0);
  assert.equal(button("Send quotation").disabled, false);
});

test("retry after a mid-save failure skips the day that already saved", async () => {
  await render({ failDay: "day-2" });
  await click("Send quotation");
  assert.match(
    container.querySelector('[role="alert"]').textContent,
    /Could not save Jul 9, 2099/,
  );
  assert.equal(posts("/send").length, 0);

  scenario.failDay = undefined;
  await click("Send quotation");
  assert.deepEqual(
    posts("/draft").map(({ body }) => JSON.parse(body).eventDayId),
    ["day-1", "day-2", "day-2"],
  );
  assert.deepEqual(
    JSON.parse(posts("/send")[0].body).days.map(
      ({ expectedDraftRevision }) => expectedDraftRevision,
    ),
    ["draft-day-1-1", "draft-day-2-3"],
  );
});

test("retry uses the saved revision if a draft response was lost", async () => {
  await render({ loseDay: "day-2" });
  await click("Send quotation");
  assert.equal(posts("/draft").length, 2);
  assert.equal(posts("/send").length, 0);

  scenario.loseDay = undefined;
  await click("Send quotation");
  assert.equal(posts("/draft").length, 2);
  assert.equal(
    JSON.parse(posts("/send")[0].body).days[1].expectedDraftRevision,
    "draft-day-2-2",
  );
});

const lostSaveCases = [
  {
    title: "changed plan, new fee",
    type: "fee",
    dayChange: "plan",
    amounts: [50000],
  },
  {
    title: "changed plan, post-loss fee edit",
    type: "fee",
    dayChange: "plan",
    edit: true,
    amounts: [60000],
  },
  {
    title: "changed pricing, post-loss discount edit",
    type: "discount",
    dayChange: "price",
    edit: true,
    amounts: [60000],
  },
  {
    title: "changed plan, draft saved during send",
    type: "fee",
    dayChange: "plan",
    reviewed: true,
    amounts: [50000],
  },
  {
    title: "changed plan, two identical fees",
    type: "fee",
    dayChange: "plan",
    count: 2,
    amounts: [50000, 50000],
  },
  {
    title: "changed plan, separate saved fee",
    type: "fee",
    dayChange: "plan",
    separateSave: true,
    amounts: [50000, 50000],
  },
  {
    title: "changed plan, reopen",
    type: "fee",
    dayChange: "plan",
    reopen: true,
    amounts: [50000],
  },
  { title: "unchanged plan, new fee", type: "fee", amounts: [50000] },
  {
    title: "unchanged plan, post-loss fee edit",
    type: "fee",
    edit: true,
    amounts: [60000],
  },
];

for (const recovery of ["Reload event days", "Review latest day"]) {
  test(`${recovery} reconciles a concurrently edited fee after a lost reply`, async () => {
    const day = days[1];
    await render(
      { loseDay: day.id, modelPersistedIds: true },
      { days: recovery === "Review latest day" ? [day] : days },
    );

    if (recovery === "Reload event days")
      await click(dayButtons()[1].textContent.trim());

    await add("fee", "Transport", "500");
    await add("fee", "Delivery", "500");
    await add("fee", "Delivery", "500");
    await click("Save draft");
    assert.match(container.textContent, /Could not save.*Connection lost/);
    scenario.loseDay = undefined;

    const saved = scenario.saved.get(day.id);

    const transport = saved.items.find(({ name }) => name === "Transport");

    scenario.saved.set(day.id, {
      ...saved,
      revision: "edited-by-another-organizer",
      items: saved.items.map((line) =>
        line.id === transport.id
          ? { ...line, fixedPriceMinor: 75000, unitPriceMinor: 75000 }
          : line,
      ),
    });

    if (recovery === "Reload event days") {
      scenario.workflow = {
        days: [{ ...days[0], status: "cancelled" }, day],
        dayDecisions: [
          { eventDayId: day.id, confirmedAt: "2026-12-21T00:00:00Z" },
        ],
      };
    } else {
      await click("Edit Transport");
      const dialog = document.querySelector("dialog");
      await change("Amount (₱)", "600", dialog);
      await click("Save", dialog);
    }

    await click("Save draft");
    await click(recovery);
    assert.equal(
      container.querySelectorAll('button[aria-label="Edit Transport"]').length,
      1,
    );
    assert.equal(
      container.querySelectorAll('button[aria-label="Edit Delivery"]').length,
      2,
    );

    if (recovery === "Review latest day") {
      assert.ok(button("Save draft").disabled);
      await click("Use saved ₱750");
    }

    await click("Save draft");

    const final = scenario.saved
      .get(day.id)
      .items.filter(({ type }) => type === "fee");

    assert.equal(
      final.find(({ name }) => name === "Transport").fixedPriceMinor,
      75000,
    );
    assert.deepEqual(
      new Set(final.map(({ id }) => id)),
      new Set(
        saved.items.filter(({ type }) => type === "fee").map(({ id }) => id),
      ),
    );
  });
}

for (const {
  title,
  type,
  dayChange,
  edit,
  reopen,
  reviewed,
  count = 1,
  separateSave,
  amounts,
} of lostSaveCases) {
  test(`draft save recovery: ${title}`, async () => {
    const day = days[1];
    const props = { days: [day] };
    const name = type === "fee" ? "Transport" : "Courtesy discount";

    const adjustmentRows = () =>
      container.querySelectorAll(`button[aria-label="Edit ${name}"]`).length;

    await render({ loseDay: day.id, modelPersistedIds: true }, props);

    for (let index = 0; index < count; index++) await add(type, name, "500");

    await click(reviewed ? "Send quotation" : "Save draft");
    assert.match(container.textContent, /Could not save.*Connection lost/);
    assert.equal(adjustmentRows(), count);
    const submitted = JSON.parse(posts("/draft")[0].body).items.at(-1);
    const saved = scenario.saved.get(day.id);

    const savedAdjustments = saved.items.filter((line) => line.type === type);

    assert.equal(savedAdjustments.length, count);
    assert.notEqual(saved.items.at(-1).id, submitted.id);
    scenario.loseDay = undefined;

    if (separateSave) {
      const items = saved.items.map((line) => ({
        ...line,
        id: crypto.randomUUID(),
      }));

      scenario.saved.set(day.id, {
        ...saved,
        revision: "separately-saved-draft",
        items,
        adjustmentInputIds: Object.fromEntries(
          items
            .filter((line) => line.type === type)
            .map(({ id }) => [id, crypto.randomUUID()]),
        ),
      });
    }

    if (edit) {
      await click(`Edit ${name}`);
      const dialog = document.querySelector("dialog");
      await change("Amount (₱)", "600", dialog);
      await click("Save", dialog);
    }

    if (dayChange) {
      const latest = preparation(day.id);
      latest.draftNeedsRefresh = true;

      if (dayChange === "plan") {
        latest.expectedScopeRevision = "c".repeat(64);
        latest.expectedDayUpdatedAt = "new-day-revision";
      } else {
        latest.expectedPricingRevision = "d".repeat(64);
        latest.items[0].item.fixedPriceMinor = 130000;
        latest.items[0].amountMinor = 130000;
      }

      scenario.preparations = { [day.id]: latest };
    }

    if (reopen) {
      await act(async () => root.unmount());
      container.remove();
      await render(scenario, props);
      assert.equal(adjustmentRows(), 1);
    } else {
      await click("Save draft");

      if (dayChange) {
        assert.equal(posts("/draft").length, 2);
        assert.equal(button("Review latest day").disabled, false);
      } else {
        assert.equal(posts("/draft").length, edit ? 2 : 1);
        assert.equal(adjustmentRows(), 1);
      }
    }

    if (dayChange) {
      await click("Review latest day");
      assert.match(container.textContent, /Latest plan loaded/);
      assert.doesNotMatch(
        container.textContent,
        /Choose which adjustments to keep/,
      );
      assert.equal(adjustmentRows(), amounts.length);
    }

    await click("Send quotation");
    const finalDraft = scenario.saved.get(day.id);

    const finalItems = finalDraft.items.filter((line) => line.type === type);

    assert.deepEqual(
      finalItems.map((line) => line.fixedPriceMinor),
      amounts,
    );
    assert.equal(
      new Set(finalItems.map((line) => line.id)).size,
      amounts.length,
    );

    if (dayChange && !separateSave)
      assert.deepEqual(
        finalItems.map(({ id }) => id),
        savedAdjustments.map(({ id }) => id),
      );

    assert.equal(
      JSON.parse(posts("/send")[0].body).days[0].expectedDraftRevision,
      finalDraft.revision,
    );
  });
}

test("hard preparation blockers name the day and reason before any save", async () => {
  const second = {
    ...preparation("day-2"),
    blockers: ["Reception hall is unavailable"],
  };
  await render({ preparations: { "day-2": second } });
  assert.ok(button("Send quotation").disabled);
  const summary = container.querySelector('[aria-label="Quotation blockers"]');
  assert.match(
    summary.textContent,
    /Jul 9, 2099.*Reception hall is unavailable/,
  );
  assert.equal(posts("/draft").length, 0);
});

test("an untouched moved day preserves the prepared line order and needs no revision reason", async () => {
  const moved = preparation("day-1");
  const charge = {
    id: "fee",
    name: "Agreed delivery",
    type: "fee",
    fixedPriceMinor: 5000,
    sortOrder: 1,
  };
  const replacement = {
    ...item,
    id: "new-service",
    serviceId: "service-2",
    name: "Lighting",
    sortOrder: 2,
  };
  moved.items.push(
    { item: charge, amountMinor: 5000, blockers: [] },
    { item: replacement, amountMinor: 120000, blockers: [] },
  );
  await render({ preparations: { "day-1": moved } }, { days: [days[0]] });
  await click("Send quotation");
  assert.equal(posts("/send").length, 1);
  const draft = JSON.parse(posts("/draft")[0].body);

  assert.equal(draft.revisionReason, null);
  assert.deepEqual(
    draft.items.map(({ name }) => name),
    ["DJ", "Agreed delivery", "Lighting"],
  );
});

test("an unpriced line on the second day is focused before either draft is written", async () => {
  const second = preparation("day-2");
  second.items[0].item.fixedPriceMinor = null;
  await render({ preparations: { "day-2": second } });
  await click("Send quotation");

  const feedback = container.querySelector('[role="alert"]');

  assert.match(feedback.textContent, /Set a price for DJ/);
  assert.ok(document.activeElement === feedback.parentElement);
  assert.match(container.textContent, /Day 2 subtotal/);
  assert.equal(posts("/draft").length, 0);
  assert.equal(posts("/send").length, 0);
});

test("an existing discount above charges is focused before either draft is written", async () => {
  const second = preparation("day-2");
  const discount = {
    id: "large-discount",
    type: "discount",
    name: "Venue credit",
    fixedPriceMinor: 120001,
    sortOrder: 1,
  };
  second.draft = {
    eventDayId: "day-2",
    items: [second.items[0].item, discount],
    reviewedAt: null,
    revisionReason: null,
  };
  await render({ preparations: { "day-2": second } });
  await click("Send quotation");

  const feedback = container.querySelector('[role="alert"]');

  assert.match(
    feedback.textContent,
    /Discounts cannot exceed this day's charges/,
  );
  assert.ok(document.activeElement === feedback.parentElement);
  assert.match(container.textContent, /Day 2 subtotal/);
  assert.equal(posts("/draft").length, 0);
  assert.equal(posts("/send").length, 0);
});

test("an unpriced extra can be edited, removed and restored on its own day", async () => {
  const extra = {
    ...item,
    id: "hours-day-2",
    part: "hours",
    name: "DJ: additional hours",
    quantity: 2,
    unitPriceMinor: null,
    fixedPriceMinor: null,
    totalHours: null,
    sortOrder: 1,
  };
  const first = preparation("day-1");
  first.items[0].item = {
    ...first.items[0].item,
    part: "base",
    quantity: 1.5,
    totalHours: null,
    unitPriceMinor: 50000,
    fixedPriceMinor: 75000,
  };
  first.items[0].amountMinor = 75000;
  const second = preparation("day-2");
  const message = "DJ: additional hours is missing an excess rate";
  second.items.push({ item: extra, amountMinor: null, blockers: [message] });
  second.blockers = [message];
  second.unpricedVenueExcessMinutes = 90;
  await render({ preparations: { "day-1": first, "day-2": second } });
  assert.match(container.textContent, /1\.5 hr × ₱500/);

  const tabs = container.querySelector(".bq-tabs");
  const dayButtons = [...tabs.querySelectorAll("button")];
  await act(async () => dayButtons[1].click());
  assert.match(container.textContent, /1 hr 30 min extra/);
  assert.match(container.textContent, /2 hr × Rate needed/);
  assert.equal(button("Send quotation").disabled, false);

  await click("Remove DJ: additional hours");
  assert.ok(
    !container.querySelector('[aria-label="Remove DJ: additional hours"]'),
  );
  assert.equal(document.activeElement?.textContent.trim(), "Undo");
  await click("Undo");
  await click("Remove DJ: additional hours");
  await click("Add back DJ: additional hours");
  await click("Edit DJ: additional hours");
  const dialog = document.querySelector("dialog");
  await change("Quantity", "3", dialog);
  await change("Rate (₱)", "650", dialog);
  await act(async () =>
    dialog.querySelector("form").dispatchEvent(
      new window.Event("submit", {
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  assert.match(container.textContent, /3 hr × ₱650/);
  assert.match(container.textContent, /₱1,950/);
  await click("Save draft");

  const saved = posts("/draft").map(({ body }) => JSON.parse(body));

  assert.ok(!saved[0].items.some(({ part }) => part === "hours"));

  const line = saved[1].items.find(({ part }) => part === "hours");

  assert.equal(line.quantity, 3);
  assert.equal(line.unitPriceMinor, 65000);
  assert.equal(line.fixedPriceMinor, 195000);
});

for (const status of ["requested", "scheduled"]) {
  test(`a revision keeps an untouched ${status} day's edited extras and leaves removed extras available`, async () => {
    const second = preparation("day-2");
    const extra = {
      ...item,
      id: "extra",
      part: "hours",
      name: "Additional DJ hours",
      quantity: 2,
      unitPriceMinor: 10000,
      fixedPriceMinor: 20000,
      totalHours: null,
      sortOrder: 1,
    };
    const removed = {
      ...extra,
      id: "removed",
      part: "guests",
      name: "Additional guests",
      sortOrder: 2,
    };
    const edited = {
      ...extra,
      quantity: 3,
      unitPriceMinor: 15000,
      fixedPriceMinor: 45000,
      amountMinor: 45000,
    };
    second.items.push(
      { item: extra, amountMinor: 20000, blockers: [] },
      { item: removed, amountMinor: 20000, blockers: [] },
    );
    second.unchangedExtraKeys = [
      "service:service-1:hours:",
      "service:service-1:guests:",
    ];
    second.unavailablePackageAddonCount = 1;

    if (status === "scheduled") second.agreedAmountMinor = 160000;

    await render(
      { preparations: { "day-2": second } },
      {
        days: [days[0], { ...days[1], status }],
        referenceOffer: {
          id: "sent",
          status: "sent",
          downPaymentMinor: null,
          expiryDays: 7,
          days: [
            {
              eventDayId: "day-2",
              items: [{ ...second.items[0].item, amountMinor: 120000 }, edited],
            },
          ],
        },
      },
    );
    const tabs = container.querySelector(".bq-tabs");
    await act(async () => tabs.querySelectorAll("button")[1].click());
    assert.match(container.textContent, /3 hr × ₱150/);
    assert.ok(button("Add back Additional guests"));
    assert.match(
      container.textContent,
      /1 selected add-on is no longer available in this package/,
    );
    await click("Save draft");
    const saved = JSON.parse(posts("/draft")[1].body);
    assert.deepEqual(
      saved.items.map(({ part, fixedPriceMinor }) => [
        part ?? null,
        fixedPriceMinor,
      ]),
      [
        [null, 120000],
        ["hours", 45000],
      ],
    );
  });
}

test("subscription: composer stops saving while blocked", async () => {
  const access = await subscriptionHarness(server, {
    createElement: React.createElement,
    act,
  });

  scenario = { saved: new Map() };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      access.gate(({ manageBlocked }) =>
        React.createElement(Composer, {
          bookingId: "inquiry-1",
          organizerId: "org",
          days,
          referenceOffer: null,
          dayDecisions: [
            { eventDayId: "day-2", confirmedAt: "2026-12-21T00:00:00Z" },
          ],
          blockedReason: manageBlocked,
          onSent() {},
        }),
      ),
    ),
  );
  assert.ok(!container.querySelector('[aria-label="Terms"]'));
  await access.set("grace");

  for (const name of ["Save draft", "Send quotation"]) {
    access.blocked(button(name));
    await access.noWrite(button(name));
  }

  await access.set("active");
  assert.equal(button("Save draft").disabled, false);
});
