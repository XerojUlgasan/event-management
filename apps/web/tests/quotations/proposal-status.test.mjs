import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const webRoot = fileURLToPath(new URL("../../", import.meta.url));

let server,
  cacheDir,
  window,
  createElement,
  act,
  createRoot,
  NotificationProvider,
  Quotations,
  BookingPackage,
  BookingList,
  BookingRequestDialog,
  CalendarPage,
  BookingRequestPage;
let root, container, requests, scenario;
const nativeFetch = globalThis.fetch;

const openStatuses = ["under_review", "needs_details", "accepted"];

const closedStatuses = ["declined", "cancelled"];

const time = "2026-11-19T00:00:00.000Z";
const laterRevision = "2026-11-19T01:00:00.000Z";

const quotedDay = (date, fields = {}) => ({
  id: date,
  date,
  startsAt: null,
  endsAt: null,
  endDate: null,
  venueId: null,
  venueName: null,
  venueDetails: null,
  setup: null,
  services: [],
  ...fields,
});

const item = {
  id: "item-1",
  type: "fee",
  name: "Flowers",
  description: "Flowers",
  fixedPriceMinor: 5000,
  includedHours: null,
  hourlyRateMinor: null,
  totalHours: null,
  sortOrder: 0,
  amountMinor: 5000,
  serviceId: null,
  packageId: null,
  venueId: null,
};

const quotation = (status = "sent") => ({
  id: "quote-1",
  eventDayId: "day-1",
  version: 1,
  currency: "PHP",
  totalAmountMinor: 105000,
  status,
  createdAt: time,
  updatedAt: time,
  sentAt: time,
  supersededAt: null,
  terms: null,
  previousQuotationId: null,
  revisionReason: null,
  items: [item],
});

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

function fakeFetch(url, options = {}) {
  const { pathname: path, search, searchParams } = new URL(url);
  const method = options.method ?? "GET";
  requests.push({
    path,
    method,
    body: options.body,
    search,
  });

  if (scenario.intercept) {
    const result = scenario.intercept(path, method, options, searchParams);

    if (result) return result;
  }

  if (method !== "GET") {
    if (scenario.conflict)
      return Promise.resolve(json({ error: "Request changed" }, 409));

    return Promise.resolve(json({ bookingRequest: { updatedAt: time } }));
  }

  if (path.endsWith("/quotations")) {
    const q = scenario.quote;
    const rows = [...(q?.sentAt ? [q] : []), ...(scenario.history ?? [])];
    const exact = new URL(url).searchParams.get("quotationId");

    return Promise.resolve(
      json({
        eventDayId: new URL(url).searchParams.get("eventDayId"),
        quotations: exact ? rows.filter((line) => line.id === exact) : rows,
        currentOffer: q?.sentAt ? q : null,
        nextCursor: null,
      }),
    );
  }

  if (path.startsWith("/v1/quotations/"))
    return Promise.resolve(
      json({ quotation: scenario.exactQuote ?? scenario.quote }),
    );

  if (path.endsWith("/package-history"))
    return Promise.resolve(
      json({ history: scenario.packageHistory ?? [], nextCursor: null }),
    );

  if (path.endsWith("/package"))
    return Promise.resolve(
      json({ package: scenario.package ?? null, bookingUpdatedAt: time }),
    );

  if (path.endsWith("/admin/services"))
    return Promise.resolve(json({ services: [], nextCursor: null }));

  if (path.endsWith("/packages"))
    return Promise.resolve(
      json({
        packages: [
          { id: "catalog-1", name: "Catalog package", updatedAt: time },
        ],
        nextCursor: null,
      }),
    );

  if (path.includes("/admin/booking-requests/"))
    return Promise.resolve(
      json({
        bookingRequest: {
          id: path.split("/").at(-1),
          status: scenario.bookingStatus ?? "under_review",
          requestedServices: scenario.requestedServices ?? [],
          updatedAt: scenario.bookingUpdatedAt ?? time,
        },
      }),
    );

  throw new Error(`Unexpected request: ${method} ${path}`);
}

before(async () => {
  window = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "sessionStorage",
    "requestAnimationFrame",
    "Element",
    "Node",
    "MutationObserver",
    "ResizeObserver",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "getComputedStyle",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = fakeFetch;
  ({ createElement, act } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cacheDir = await mkdtemp(join(tmpdir(), "clemora-proposal-ui-"));
  server = await createServer({
    root: webRoot,
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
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
  ({ Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  ));
  ({ BookingPackage } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingPackage.tsx",
  ));
  ({ CalendarPage } = await server.ssrLoadModule(
    "/src/components/workspaces/admin/calendar/CalendarPage.tsx",
  ));
  ({ BookingList } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingList.tsx",
  ));
  ({ BookingRequestDialog } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingRequestDialog.tsx",
  ));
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

  container?.remove();
  root = null;
  await window.happyDOM.abort();
});
after(async () => {
  globalThis.fetch = nativeFetch;
  await server?.close();

  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });

  window?.close();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(Component, props, reset = true) {
  if (Component === Quotations || Component === BookingPackage)
    props = { eventDayId: "day-1", ...props };

  if (reset) {
    requests = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root.render(
      createElement(
        NotificationProvider,
        null,
        createElement(Component, props),
      ),
    );
  });
  await flush();
}

function button(label) {
  const dialog = document.querySelector("dialog[open]");

  return [...(dialog ?? container).querySelectorAll("button")].find(
    (element) =>
      element.getAttribute("aria-label") === label ||
      element.textContent.trim() === label,
  );
}

async function click(label) {
  const target = button(label);
  assert.ok(target, `Missing button: ${label}`);
  assert.equal(target.disabled, false, `Disabled button: ${label}`);
  await act(async () => {
    target.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await flush();
}

function writes() {
  return requests.filter((request) => request.method !== "GET");
}

test("package history shows names and falls back without exposing actor IDs", async () => {
  const after = {
    name: "Package",
    maxGuests: 50,
    price: { amountMinor: 10000 },
    sections: [],
    addonServices: [],
  };
  scenario = {
    packageHistory: [
      {
        id: "one",
        actorId: "private-actor-one",
        actorName: "Ada Santos",
        action: "booking.custom_package_created",
        before: null,
        after,
        createdAt: time,
      },
      {
        id: "two",
        actorId: "private-actor-two",
        actorName: "  ",
        action: "booking.custom_package_updated",
        before: null,
        after,
        createdAt: time,
      },
      {
        id: "three",
        actorId: "private-actor-three",
        action: "booking.custom_package_updated",
        before: null,
        after,
        createdAt: time,
      },
    ],
  };
  await render(BookingPackage, { id: "booking-1", admin: true });
  assert.match(container.textContent, /Ada Santos/);
  assert.equal(
    (container.textContent.match(/Unknown administrator/g) ?? []).length,
    2,
  );
  assert.doesNotMatch(container.textContent, /private-actor/);
});

test("calendar drawer uses the example event name", async () => {
  scenario = {};
  await render(CalendarPage, {});
  await click("Tasting · Mendoza");
  assert.match(document.body.textContent, /Related eventMendoza–Reyes Wedding/);
  assert.doesNotMatch(document.body.textContent, /CLM-2048/);
});

const submittedBooking = {
  inquiryDetails: {
    contact: { name: "Ada Santos", phoneNumber: "5551234567" },
    package: { name: "Original Garden" },
    guestCount: 22,
    venueMode: "outside",
    venuePreference: "West hall",
    dateFlexible: false,
    notes: "Step-free entrance",
  },
  agreedDetails: { guestCount: 30 },
  resolvedDetails: { guestCount: 30 },
  eventDays: [],
  durationHours: null,
  requestedDayCount: null,
  requestedDays: null,
  requestedServices: [],
};

test("admin booking heading identifies the event", async () => {
  scenario = {
    intercept: (path) =>
      path === "/v1/admin/booking-requests/booking-1"
        ? Promise.resolve(
            json({
              bookingRequest: {
                id: "booking-1",
                reference: "BR-private-uuid",
                eventType: "Wedding",
                packageName: "Garden package",
                ...submittedBooking,
                status: "under_review",
                timeZone: "Asia/Manila",
                createdAt: time,
                updatedAt: time,
              },
            }),
          )
        : null,
  };
  await render(BookingRequestPage, { bookingRequestId: "booking-1" });
  assert.equal(
    container.querySelector("h1")?.textContent,
    "Wedding booking request",
  );
  assert.doesNotMatch(container.textContent, /BR-private-uuid/);
});

for (const [status, salesMilestone, badge, editable] of [
  ["accepted", null, "Accepted for processing", true],
  ["under_review", "quote_sent", "Quote sent", true],
  ["under_review", "booking_confirmed", "Booking confirmed", false],
  ["needs_details", "inquiry_closed", "Inquiry closed", false],
  ["cancelled", "quote_sent", "Cancelled", false],
  ["declined", "quote_sent", "Declined", false],
]) {
  test(`My events shows ${badge} and the allowed customer actions`, async () => {
    const booking = {
      id: "booking-1",
      reference: "customer-event",
      eventType: "Wedding",
      ...submittedBooking,
      requestedDayCount: 1,
      eventDays: [
        {
          ...quotedDay("2099-12-05"),
          status:
            salesMilestone === "booking_confirmed" ? "scheduled" : "requested",
          replacementEventDayId: null,
        },
      ],
      requestedServices: [],
      timeZone: "Asia/Manila",
      createdAt: time,
      submittedAt: time,
      updatedAt: time,
      status,
      salesMilestone,
    };
    scenario = {
      intercept(path) {
        if (path === "/v1/booking-requests/mine")
          return Promise.resolve(
            json({ bookingRequests: [booking], nextCursor: null }),
          );

        if (path === "/v1/booking-requests/booking-1")
          return Promise.resolve(json({ bookingRequest: booking }));
      },
    };
    await render(BookingList, { requestedId: booking.id });
    const dialog = document.querySelector("dialog[open]");
    assert.equal(dialog.querySelector(".badge").textContent, badge);
    assert.match(dialog.textContent, /Request details.*Ada Santos/);
    assert.match(dialog.textContent, /December 5, 2099.*Time to be arranged/);
    assert.match(dialog.textContent, /Step-free entrance/);
    assert.equal(!!button("Cancel request"), editable);
    assert.equal(!!button("Edit times"), editable);
    assert.equal(button("Save times"), undefined);

    if (editable) await click("Edit times");

    assert.equal(!!button("Save times"), editable);
    assert.ok(button("Quotation"));

    if (!editable) assert.doesNotMatch(dialog.textContent, /not reserved/);

    assert.deepEqual(writes(), []);
  });
}

for (const sentDayId of ["shown-day", "earlier-day"]) {
  test(`My events opens a quotation on ${sentDayId} when it holds the sent offer`, async () => {
    const booking = {
      ...submittedBooking,
      id: "booking-1",
      eventType: "Wedding",
      status: "accepted",
      salesMilestone: "quote_sent",
      timeZone: "Asia/Manila",
      submittedAt: time,
      createdAt: time,
      updatedAt: time,
      eventDays: [
        {
          ...quotedDay("2026-11-20"),
          id: "earlier-day",
          status: "requested",
        },
        {
          ...quotedDay("2099-12-05"),
          id: "shown-day",
          status: "requested",
        },
      ],
    };
    scenario = {
      intercept(path, _method, _options, query) {
        if (path === "/v1/booking-requests/mine")
          return json({ bookingRequests: [booking], nextCursor: null });

        if (path === "/v1/booking-requests/booking-1/quotations") {
          const eventDayId = query.get("eventDayId");
          const currentOffer =
            eventDayId === sentDayId ? { ...quotation(), eventDayId } : null;

          return json({
            eventDayId,
            currentOffer,
            quotations: currentOffer ? [currentOffer] : [],
            nextCursor: null,
          });
        }
      },
    };
    await render(BookingList);
    assert.equal(
      container.querySelector("article time").dateTime,
      "2099-12-05",
    );
    const opener = button("View quotation");
    opener.focus();
    await click("View quotation");

    const dialog = document.querySelector("dialog[open]");
    assert.equal(dialog.querySelector("select").value, sentDayId);
    assert.match(dialog.textContent, /Quote total/);
    assert.equal(
      document.activeElement,
      dialog.querySelector('[role="tabpanel"]'),
    );
    await click("Close request details");
    assert.equal(document.activeElement, opener);
    assert.deepEqual(writes(), []);
  });
}

test("admin cancellation requires a customer-visible reason and reveals the saved history", async () => {
  const booking = {
    id: "booking-1",
    status: "accepted",
    timeZone: "Asia/Manila",
    ...submittedBooking,
    updatedAt: time,
  };
  const reason = "Customer requested cancellation.";
  scenario = {
    intercept: (path, method) => {
      if (path.endsWith("/status") && method === "PATCH")
        return Promise.resolve(
          json({
            bookingRequest: {
              ...booking,
              status: "cancelled",
              updatedAt: laterRevision,
            },
          }),
        );

      if (path.endsWith("/status-history"))
        return Promise.resolve(
          json({
            history: [
              {
                id: "change-1",
                status: "cancelled",
                createdAt: laterRevision,
                reason,
              },
            ],
            nextCursor: null,
          }),
        );

      if (path.endsWith("/booking-requests/booking-1"))
        return Promise.resolve(json({ bookingRequest: booking }));

      return null;
    },
  };

  await render(BookingRequestPage, { bookingRequestId: booking.id });
  await click("Change status");
  assert.equal(button("Save status").disabled, true);
  const select = await change("New status", "cancelled");
  assert.deepEqual(
    Array.from(select.options, (option) => option.value),
    ["", "needs_details", "declined", "cancelled"],
  );
  assert.equal(button("Cancel request").disabled, true);
  assert.match(
    container.textContent,
    /Visible to the customer in status history/,
  );
  assert.match(container.textContent, /cancels its scheduled event days/);
  await change("Reason (required)", reason);
  await click("Details");
  assert.equal(container.querySelector("textarea").value, reason);
  await click("Cancel request");

  assert.deepEqual(JSON.parse(writes()[0].body), {
    status: "cancelled",
    reason,
  });
  assert.equal(writes().length, 1);
  assert.equal(button("Change status"), undefined);
  assert.equal(
    container.querySelector(".booking-request-status-row").textContent,
    "Cancelled",
  );
  assert.equal(
    container.querySelector("details.booking-request-history").open,
    true,
  );
  assert.equal(
    container.querySelector(".booking-status-timeline li p").textContent,
    reason,
  );
  assert.equal(button("Load older changes"), undefined);
});

test("late booking refresh cannot enable writes in a different quotation scope", async () => {
  let resolveOld;
  let firstBookingCalls = 0;
  scenario = {
    quote: quotation("sent"),
    intercept: (path) => {
      if (path.endsWith("/booking-1")) {
        firstBookingCalls++;

        if (firstBookingCalls === 1)
          return Promise.resolve(json({ error: "Unavailable" }, 503));

        return new Promise((resolve) => {
          resolveOld = resolve;
        });
      }

      if (path.endsWith("/booking-2"))
        return Promise.resolve(
          json({
            bookingRequest: {
              id: "booking-2",
              status: "cancelled",
              updatedAt: time,
            },
          }),
        );

      return null;
    },
  };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    quotationId: "quote-1",
  });
  await click("Refresh booking");
  await render(
    Quotations,
    { admin: true, bookingId: "booking-2", quotationId: "quote-2" },
    false,
  );
  assert.match(container.textContent, /request is cancelled/);
  await act(async () =>
    resolveOld(
      json({
        bookingRequest: {
          id: "booking-1",
          status: "under_review",
          updatedAt: time,
        },
      }),
    ),
  );
  await flush();
  assert.match(container.textContent, /request is cancelled/);
  assert.equal(button("Revise this offer"), undefined);
  assert.equal(writes().length, 0);
});

test("closed booking preserves sent offer and expandable superseded history", async () => {
  scenario = {
    quote: quotation("sent"),
    history: [
      {
        ...quotation("superseded"),
        id: "old-quote",
        version: 1,
        sentAt: time,
        supersededAt: time,
        items: [{ ...item, name: "Earlier flowers", description: null }],
      },
    ],
  };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    bookingStatus: "declined",
  });
  assert.match(container.textContent, /Sent/);
  assert.match(container.textContent, /Earlier versions/);

  const history = [...container.querySelectorAll("button")].find((element) =>
    element.textContent.includes("Version 1"),
  );

  assert.ok(history);
  await act(async () =>
    history.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
  assert.match(container.textContent, /Earlier flowers/);
  assert.equal(button("Revise this offer"), undefined);
  assert.equal(writes().length, 0);
});

test("customer exact-version view uses the requested offer and has no admin writes", async () => {
  scenario = { quote: quotation("sent") };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: "quote-1",
  });
  assert.match(container.textContent, /Flowers/);
  assert.doesNotMatch(container.textContent, /Discuss this .* in Messages/);
  assert.equal(button("Revise this offer"), undefined);
  assert.equal(button("Send"), undefined);
  assert.ok(requests.some(({ path }) => path === "/v1/quotations/quote-1"));
  assert.equal(writes().length, 0);
});

async function change(label, value) {
  const scope = document.querySelector("dialog[open]") ?? container;

  const labelNode = [...scope.querySelectorAll("label")].find((node) =>
    node.textContent.trim().startsWith(label),
  );

  assert.ok(labelNode, `Missing label ${label}`);
  const control = document.getElementById(labelNode.htmlFor);
  const prototype = Object.getPrototypeOf(control);
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  assert.ok(setter, `Missing value setter for ${label}`);

  await act(async () => {
    setter.call(control, value);
    control.dispatchEvent(
      new window.Event(control.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  });

  return control;
}

test("customers can edit requested times and see the previous day after a confirmed move", async () => {
  const requested = {
    ...quotedDay("2099-05-21"),
    id: "original",
    startsAt: "2099-05-21T14:00:00Z",
    endsAt: "2099-05-21T17:00:00Z",
  };
  const moved = {
    ...quotedDay("2099-06-12"),
    id: "replacement",
    status: "scheduled",
    replacementEventDayId: null,
    startsAt: "2099-06-12T14:00:00Z",
    endsAt: "2099-06-12T17:00:00Z",
  };
  const booking = {
    ...submittedBooking,
    id: "booking-1",
    reference: "test",
    eventType: "Wedding",
    status: "accepted",
    timeZone: "Asia/Manila",
    requestedDayCount: 1,
    requestedDays: [requested],
    eventDays: [
      { ...requested, status: "requested", replacementEventDayId: null },
    ],
    durationHours: 3,
    submittedAt: time,
    createdAt: time,
    updatedAt: time,
  };
  scenario = {
    intercept(path) {
      if (path === "/v1/booking-requests/mine")
        return Promise.resolve(
          json({ bookingRequests: [booking], nextCursor: null }),
        );

      if (path.endsWith("/booking-requests/booking-1"))
        return Promise.resolve(json({ bookingRequest: booking }));
    },
  };
  await render(BookingList, { requestedId: booking.id });
  await click("Edit times");
  assert.ok(button("Save times"));
  await act(async () => root.unmount());
  container.remove();
  root = null;
  booking.requestedDays = null;
  booking.salesMilestone = "booking_confirmed";
  booking.eventDays = [
    { ...requested, status: "moved", replacementEventDayId: moved.id },
    moved,
  ];
  await render(BookingList, { requestedId: booking.id });
  const dialog = document.querySelector("dialog");
  assert.match(dialog.textContent, /June 12, 2099.*Scheduled/);
  assert.match(
    dialog.textContent,
    /May 21, 2099.*Moved.*Replacement date · Jun 12, 2099/,
  );
  assert.equal(button("Edit times"), undefined);
  assert.equal(button("Save times"), undefined);
  assert.equal(writes().length, 0);
});

test("refreshing one day cannot submit a second day's draft on the new revision", async () => {
  const dates = ["2099-05-21", "2099-05-22"];

  const days = dates.map((date) => ({
    ...quotedDay(date),
    id: date,
    status: "requested",
    startsAt: `${date}T03:00:00Z`,
    endsAt: `${date}T05:00:00Z`,
    replacementEventDayId: null,
  }));

  const booking = {
    ...submittedBooking,
    id: "booking-1",
    eventType: "Workshop",
    status: "under_review",
    timeZone: "Asia/Manila",
    requestedDayCount: days.length,
    requestedDays: days,
    eventDays: days,
    submittedAt: time,
    createdAt: time,
    updatedAt: time,
  };

  scenario = {
    intercept(path, method) {
      if (path === "/v1/booking-requests/mine")
        return Promise.resolve(
          json({ bookingRequests: [booking], nextCursor: null }),
        );

      if (path.endsWith("/times") && method === "PATCH") {
        booking.updatedAt = laterRevision;
        booking.eventDays = [
          { ...days[0], startsAt: `${dates[0]}T02:00:00Z` },
          days[1],
        ];

        return Promise.resolve(json({ error: "Booking changed" }, 409));
      }

      if (path.endsWith("/booking-requests/booking-1"))
        return Promise.resolve(json({ bookingRequest: booking }));
    },
  };

  await render(BookingList, { requestedId: booking.id });

  for (const day of document.querySelectorAll(".requested-day"))
    await act(async () =>
      day.querySelector(".requested-day-editor button").click(),
    );

  const [first, second] = document.querySelectorAll(".requested-day-form");

  const submit = (form) =>
    act(async () => {
      form.dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    });

  const start = first.querySelector('input[type="time"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(start, "12:00");
    start.dispatchEvent(new window.Event("input", { bubbles: true }));
    start.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await submit(second);
  assert.match(second.textContent, /Booking changed/);
  await act(async () => second.querySelector('button[type="button"]').click());
  assert.match(first.textContent, /Refresh saved times before saving/);
  assert.equal(start.value, "12:00");
  assert.equal(first.querySelector('button[type="submit"]').disabled, true);
  await submit(first);
  assert.equal(writes().length, 1);
  assert.equal(JSON.parse(writes()[0].body).expectedUpdatedAt, time);
});

// Composer, review, retry and confirmation behavior now belongs to the daily
// composer and confirmation suites. Booking-wide add-ons and shared-day charges
// were retired; sent items and history below use the daily quotation contract.
test("package editing closes when this day's booking becomes read-only", async () => {
  scenario = {};
  await render(BookingPackage, {
    id: "booking-1",
    admin: true,
    editable: true,
  });

  const read = requests.find(({ path }) => path.endsWith("/package"));

  assert.equal(new URLSearchParams(read.search).get("eventDayId"), "day-1");
  await click("Create custom package");
  assert.ok(document.querySelector("dialog[open]"));
  await render(
    BookingPackage,
    { id: "booking-1", admin: true, editable: false },
    false,
  );
  assert.equal(document.querySelector("dialog[open]"), null);
  assert.equal(button("Create custom package"), undefined);
  assert.deepEqual(writes(), []);
});

for (const status of [...openStatuses, ...closedStatuses]) {
  test(`quotation availability follows ${status} for the selected day`, async () => {
    scenario = {};
    await render(Quotations, {
      admin: true,
      bookingId: "booking-1",
      bookingStatus: status,
    });
    assert.equal(!!button("Prepare quotation"), openStatuses.includes(status));
    assert.equal(
      new URLSearchParams(
        requests.find(({ path }) => path.endsWith("/quotations")).search,
      ).get("eventDayId"),
      "day-1",
    );
    assert.deepEqual(writes(), []);
  });
}

test("exact customer version displays its saved item, date and server amounts without writes", async () => {
  const discount = {
    ...item,
    id: "discount",
    type: "discount",
    name: "Courtesy discount",
    description: null,
    fixedPriceMinor: 1000,
    amountMinor: 1000,
    sortOrder: 1,
  };
  scenario = {
    exactQuote: {
      ...quotation("superseded"),
      version: 1,
      supersededAt: laterRevision,
      items: [item, discount],
      totalAmountMinor: 4000,
    },
  };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: "old-quote",
    eventDate: "2099-07-08",
  });
  // The direct endpoint must return the exact requested id.
  assert.match(container.textContent, /Quotation unavailable/);
  await act(async () => root.unmount());
  container.remove();
  root = null;
  scenario.exactQuote.id = "old-quote";
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: "old-quote",
    eventDate: "2099-07-08",
  });
  assert.match(container.textContent, /Version 1/);
  assert.match(container.textContent, /Jul 8, 2099/);
  assert.match(container.textContent, /Flowers/);
  assert.match(container.textContent, /Courtesy discount/);
  assert.match(container.textContent, /₱40\.00/);
  assert.match(container.textContent, /-₱10\.00/);
  assert.doesNotMatch(container.textContent, /private-actor|Revise this offer/);
  assert.deepEqual(writes(), []);
});

test("wrong-day exact quotation and wrong-day history never display private offer data", async () => {
  const other = {
    ...quotation(),
    id: "other-quote",
    eventDayId: "day-2",
    items: [{ ...item, name: "Private other day" }],
  };
  scenario = { exactQuote: other };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: other.id,
  });
  assert.match(container.textContent, /Quotation unavailable/);
  assert.doesNotMatch(container.textContent, /Private other day/);
  await act(async () => root.unmount());
  container.remove();
  root = null;
  scenario = { quote: other };
  await render(Quotations, { admin: false, bookingId: "booking-1" });
  assert.match(
    container.textContent,
    /Quotation history does not match the selected day/,
  );
  assert.doesNotMatch(container.textContent, /Private other day/);
  assert.deepEqual(writes(), []);
});

test("current daily quotation refresh shows latest version and historical saved items", async () => {
  const old = {
    ...quotation("superseded"),
    id: "old-quote",
    version: 1,
    supersededAt: laterRevision,
    items: [{ ...item, name: "Old flowers", description: null }],
  };
  scenario = {
    quote: {
      ...quotation(),
      id: "new-quote",
      version: 2,
      items: [{ ...item, name: "New flowers", description: null }],
    },
    history: [old],
  };
  await render(Quotations, { admin: false, bookingId: "booking-1" });
  assert.match(container.textContent, /Version 2/);
  assert.match(container.textContent, /New flowers/);
  await act(async () =>
    container.querySelector(".quotation-history-item").click(),
  );
  assert.match(
    container.querySelector(".quotation-history-body").textContent,
    /Old flowers/,
  );
  await render(
    Quotations,
    { admin: false, bookingId: "booking-1", bookingRevision: laterRevision },
    false,
  );
  assert.match(container.textContent, /New flowers/);
  assert.ok(
    requests.filter(({ path }) => path.endsWith("/quotations")).length >= 2,
  );
  assert.deepEqual(writes(), []);
});

test("manual request requires distinct dates and submits each selected day", async () => {
  scenario = {
    intercept(path) {
      if (path === "/v1/me")
        return Promise.resolve(
          json({
            id: "customer-1",
            role: "customer",
            displayName: "Ana Reyes",
          }),
        );

      if (path === "/v1/booking-requests")
        return Promise.resolve(json({ bookingRequest: { id: "saved" } }));
    },
  };
  sessionStorage.clear();
  await render(BookingRequestDialog, {
    item: null,
    conversationId: "manual",
    onClose() {},
  });
  await change("Event type", "Wedding");
  assert.equal(document.querySelector('[type="date"]').required, true);
  await click("Continue");
  assert.match(document.body.textContent, /date/i);
  assert.deepEqual(writes(), []);
  await change("Event date", "2099-05-23");
  await click("Add another day");
  const dates = [...document.querySelectorAll('[type="date"]')];
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(dates[1], "2099-05-23");
    dates[1].dispatchEvent(new window.Event("input", { bubbles: true }));
    dates[1].dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click("Continue");
  assert.match(document.body.textContent, /different date/i);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(dates[1], "2099-05-21");
    dates[1].dispatchEvent(new window.Event("input", { bubbles: true }));
    dates[1].dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click("Continue");
  await change("Mobile number", "9171234567");
  await click("Continue");
  await click("Submit request");
  const body = JSON.parse(writes()[0].body);
  assert.deepEqual(
    body.requestedDays.map(({ date }) => date),
    ["2099-05-23", "2099-05-21"],
  );
  assert.equal(body.conversationId, "manual");
  assert.match(
    document.body.textContent,
    /Your booking request has been submitted/,
  );
});

test("missing daily proposal prevents quotation preparation", async () => {
  scenario = {};
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    bookingStatus: "accepted",
    proposalAvailable: false,
  });
  assert.match(container.textContent, /Prepare or choose a package/);
  assert.equal(button("Prepare quotation"), undefined);
  assert.deepEqual(writes(), []);
});

for (const sendResult of ["pending", "stale"]) {
  test(`daily send handles ${sendResult} without duplicate writes`, async () => {
    let release;
    const preparedItem = { ...item };
    delete preparedItem.amountMinor;
    scenario = {
      intercept(path, method) {
        if (path.endsWith("/quotations/prepare"))
          return Promise.resolve(
            json({
              preparation: {
                eventDayId: "day-1",
                bookingRequestId: "booking-1",
                expectedScopeRevision: "a".repeat(64),
                expectedPricingRevision: "b".repeat(64),
                expectedDayUpdatedAt: time,
                currentOffer: null,
                draft: null,
                blockers: [],
                items: [
                  { item: preparedItem, amountMinor: 5000, blockers: [] },
                ],
              },
            }),
          );

        if (path.endsWith("/quotations/send") && method === "POST") {
          if (sendResult === "stale")
            return Promise.resolve(json({ error: "Quote changed" }, 409));

          return new Promise((resolve) => {
            release = () => resolve(json({ quotation: quotation() }));
          });
        }
      },
    };
    await render(Quotations, {
      admin: true,
      bookingId: "booking-1",
      bookingStatus: "accepted",
    });
    await click("Prepare quotation");
    await click("Send");
    assert.equal(writes().length, 1);
    assert.equal(JSON.parse(writes()[0].body).eventDayId, "day-1");
    assert.equal(button("Send").disabled, true);
    await act(async () =>
      button("Send").dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      ),
    );
    assert.equal(writes().length, 1);

    if (sendResult === "pending") {
      await act(async () => release());
      await flush();
    } else {
      assert.match(container.textContent, /Quote changed/);
      assert.match(
        container.textContent,
        /Refresh quotation and discard edits/,
      );
    }
  });
}

test("stale daily package save requires booking refresh before retry", async () => {
  scenario = { conflict: true };
  let refreshes = 0;
  await render(BookingPackage, {
    id: "booking-1",
    admin: true,
    editable: true,
    refreshBooking: async () => {
      refreshes++;
    },
  });
  await click("Create custom package");
  await change("Package name", "Garden");
  await change("Package price", "1000");
  await click("Continue to editor");
  await click("Save private package");
  assert.equal(writes().length, 1);
  assert.equal(JSON.parse(writes()[0].body).eventDayId, "day-1");
  assert.match(container.textContent, /Refresh the booking before retrying/);
  assert.equal(button("Save private package"), undefined);
  scenario.conflict = false;
  await click("Refresh booking");
  assert.equal(refreshes, 1);
  assert.equal(writes().length, 1);
  assert.ok(button("Create custom package"));
});

test("admin exact version reads history for the selected day", async () => {
  const previous = {
    ...quotation("superseded"),
    id: "old-quote",
    version: 1,
    supersededAt: laterRevision,
    items: [{ ...item, name: "Historical flowers", description: null }],
  };
  const latest = { ...quotation(), id: "new-quote", version: 2 };
  scenario = { quote: latest, history: [previous] };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    bookingStatus: "accepted",
    quotationId: previous.id,
    eventDate: "2099-07-08",
  });
  assert.match(container.textContent, /Version 1/);
  assert.match(container.textContent, /Historical flowers/);
  assert.match(container.textContent, /Jul 8, 2099/);
  assert.equal(button("Revise this offer"), undefined);
  assert.equal(
    new URLSearchParams(
      requests.find(({ path }) => path.endsWith("/quotations")).search,
    ).get("eventDayId"),
    "day-1",
  );
  assert.deepEqual(writes(), []);
});
