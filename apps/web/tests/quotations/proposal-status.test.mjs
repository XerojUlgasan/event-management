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

const time = "2026-11-19T00:00:00.000Z";
const laterRevision = "2026-11-19T01:00:00.000Z";

const quotedDay = (date, fields = {}) => ({
  id: date,
  date,
  startsAt: null,
  endsAt: null,
  endDate: null,
  guestCount: null,
  venueVersionId: null,
  latestVenueVersionId: null,
  venueIsSeparate: false,
  venueMaxGuests: null,
  venueIncludedMinutes: null,
  venueExcessMinutes: 0,
  venueOvertimeRateMinor: null,
  packageId: null,
  packageVersionId: null,
  latestPackageVersionId: null,
  packageName: null,
  packageMaxGuests: null,
  packageIncludedMinutes: null,
  packageAddons: [],
  packageVenueId: null,
  packageVenueName: null,
  packageVenueMaxGuests: null,
  notes: null,
  status: "requested",
  replacementEventDayId: null,
  declineReason: null,
  updatedAt: time,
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
  totalHours: null,
  sortOrder: 0,
  amountMinor: 5000,
  serviceId: null,
  packageId: null,
  venueId: null,
};

const quotation = (status = "sent") => ({
  id: "quote-1",
  bookingRequestId: "booking-1",
  version: 1,
  currency: "PHP",
  totalAmountMinor: 105000,
  status,
  createdAt: time,
  updatedAt: time,
  sentAt: time,
  supersededAt: status === "superseded" ? laterRevision : null,
  previousQuotationId: null,
  downPaymentMinor: null,
  expiryDays: null,
  expiresAt: null,
  customerResponse: null,
  responseMessage: null,
  respondedAt: null,
  withdrawnAt: null,
  canRespond: status === "sent",
  canWithdraw: false,
  days: [
    {
      id: "daily-1",
      eventDayId: "day-1",
      eventDate: "2099-07-08",
      guestCount: 20,
      startsAt: null,
      endsAt: null,
      setup: null,
      revisionReason: null,
      totalAmountMinor: 105000,
      items: [item],
    },
  ],
});

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

function fakeFetch(url, options = {}) {
  const path = new URL(url).pathname;
  const method = options.method ?? "GET";
  requests.push({
    path,
    method,
    body: options.body,
    search: new URL(url).search,
  });

  if (path === "/v1/booking-requests/mine/change-requests")
    return Promise.resolve(json({ requests: [] }));

  if (path.endsWith("/planning-catalog"))
    return Promise.resolve(
      json({
        organizer: { id: "org", slug: "org", name: "Organizer" },
        items: [],
      }),
    );

  if (scenario.intercept) {
    const result = scenario.intercept(path, method, options);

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
        bookingRequestId: "booking-1",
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
    assert.match(dialog.textContent, /December 5, 2099/);
    assert.match(dialog.textContent, /StartsNot setEndsNot set/);
    assert.match(dialog.textContent, /Step-free entrance/);
    assert.equal(!!button("Cancel request"), editable);
    assert.equal(
      !!button("Edit"),
      editable || salesMilestone === "booking_confirmed",
    );
    assert.ok(!button("Save changes"));
    assert.ok(button("Quotation"));

    if (!editable) assert.doesNotMatch(dialog.textContent, /not reserved/);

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
  assert.ok(!button("Change status"));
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
  assert.ok(!button("Load older changes"));
});

test("late quotation history cannot replace another booking scope", async () => {
  let resolveOld;
  scenario = {
    intercept(path) {
      if (path === "/v1/admin/booking-requests/booking-1/quotations")
        return new Promise((resolve) => {
          resolveOld = resolve;
        });

      if (path === "/v1/admin/booking-requests/booking-2/quotations")
        return Promise.resolve(
          json({
            bookingRequestId: "booking-2",
            quotations: [],
            currentOffer: null,
            nextCursor: null,
          }),
        );
    },
  };
  await render(Quotations, { admin: true, bookingId: "booking-1" });
  await render(Quotations, { admin: true, bookingId: "booking-2" }, false);
  assert.match(container.textContent, /No quotation has been sent/);
  await act(async () =>
    resolveOld(
      json({
        bookingRequestId: "booking-1",
        quotations: [quotation()],
        currentOffer: quotation(),
        nextCursor: null,
      }),
    ),
  );
  await flush();
  assert.match(container.textContent, /No quotation has been sent/);
  assert.doesNotMatch(container.textContent, /Flowers/);
  assert.equal(writes().length, 0);
});

test("closed booking preserves sent offer and selectable superseded history", async () => {
  const old = quotation("superseded");
  old.id = "old-quote";
  old.days[0].items = [{ ...item, name: "Earlier flowers" }];
  scenario = { quote: { ...quotation(), version: 2 }, history: [old] };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    readOnly: true,
  });
  assert.match(container.textContent, /Version 2/);
  assert.match(container.textContent, /Awaiting customer/);
  const select = container.querySelector('[aria-label="Quotation version"]');
  await act(async () => {
    select.value = old.id;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.match(container.textContent, /Earlier flowers/);
  assert.ok(!button("Revise quotation"));
  assert.equal(writes().length, 0);
});

test("customer exact-version view uses the requested booking offer without admin writes", async () => {
  scenario = { quote: quotation("sent") };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: "quote-1",
  });
  assert.match(container.textContent, /Flowers/);
  assert.match(container.textContent, /Awaiting your reply/);
  assert.ok(!button("Revise quotation"));
  assert.ok(!button("Send quotation"));
  assert.equal(
    new URLSearchParams(
      requests.find(({ path }) => path.endsWith("/quotations")).search,
    ).get("quotationId"),
    "quote-1",
  );
  assert.equal(writes().length, 0);
});

for (const admin of [false, true]) {
  test(`a scheduled day shows the proposed and agreed amounts for ${admin ? "staff" : "customers"}`, async () => {
    const quote = quotation();
    quote.days[0].agreedAmountMinor = 100000;
    scenario = { quote };
    await render(Quotations, {
      admin,
      bookingId: "booking-1",
      days: [{ id: "day-1", date: "2099-07-08", status: "scheduled" }],
    });

    assert.match(
      container.querySelector(".quotation-day-amount").textContent,
      /₱1,050Agreed ₱1,000/,
    );
    assert.match(
      container.querySelector(".quotation-day-row").textContent,
      /Scheduled/,
    );
  });
}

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
  assert.ok(button("Edit"));
  assert.ok(!button("Save changes"));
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
  assert.match(dialog.textContent, /Scheduled/);
  assert.match(dialog.textContent, /May 21, 2099.*Moved to June 12, 2099/);
  assert.ok(!button("Save changes"));
  assert.equal(writes().length, 0);
});

test("stale requested day requires latest plan before saving", async () => {
  const day = {
    ...quotedDay("2099-05-21"),
    id: "day-1",
    guestCount: 20,
    startsAt: "2099-05-21T03:00:00Z",
    endsAt: "2099-05-21T05:00:00Z",
    updatedAt: time,
  };
  const second = {
    ...day,
    id: "day-2",
    date: "2099-05-22",
    guestCount: 35,
    startsAt: "2099-05-22T03:00:00Z",
    endsAt: "2099-05-22T05:00:00Z",
  };
  const booking = {
    ...submittedBooking,
    id: "booking-1",
    organizerId: "org",
    eventType: "Workshop",
    status: "under_review",
    timeZone: "Asia/Manila",
    requestedDayCount: 2,
    requestedDays: [day, second],
    eventDays: [day, second],
    submittedAt: time,
    createdAt: time,
    updatedAt: time,
  };
  let stale = true;
  scenario = {
    intercept(path, method) {
      if (path === "/v1/booking-requests/mine")
        return Promise.resolve(
          json({ bookingRequests: [booking], nextCursor: null }),
        );

      if (path.endsWith("/booking-requests/booking-1"))
        return Promise.resolve(json({ bookingRequest: booking }));

      if (path.endsWith("/requested-change") && method === "POST") {
        if (stale) {
          booking.eventDays = [{ ...day, updatedAt: laterRevision }, second];

          return Promise.resolve(json({ error: "Booking changed" }, 409));
        }

        return Promise.resolve(json({ bookingRequest: booking }));
      }
    },
  };
  await render(BookingList, { requestedId: booking.id });
  await click("Edit");

  const setStart = async (value) => {
    const input =
      document.querySelector('input[name="startTime"]') ??
      document.querySelector('input[type="time"]');
    assert.ok(input);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };

  await setStart("14:00");
  let form = document.querySelector("form.planning-day-editor");
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  await flush();
  assert.match(document.body.textContent, /End must follow start/);
  assert.ok(!button("Save changes"));
  assert.equal(writes().length, 0);
  await setStart("12:00");
  form = document.querySelector("form.planning-day-editor");
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  await flush();
  assert.ok(button("Save changes"));
  assert.equal(writes().length, 0);
  await click("Save changes");
  assert.match(document.body.textContent, /This day changed/);
  assert.ok(!button("Save changes"));
  assert.equal(writes().length, 1);
  assert.equal(JSON.parse(writes()[0].body).expectedUpdatedAt, time);
  assert.match(writes()[0].path, /\/days\/day-1\/requested-change$/);
  assert.equal(JSON.parse(writes()[0].body).payload.day.guestCount, 20);
  assert.doesNotMatch(writes()[0].body, /day-2/);
  assert.equal(booking.eventDays[1].guestCount, 35);
  stale = false;
  await click("Load latest plan");
  assert.equal(writes().length, 1);
  await setStart("12:00");
  form = document.querySelector("form.planning-day-editor");
  await act(async () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  await flush();
  await click("Save changes");
  assert.equal(writes().length, 2);
  assert.equal(JSON.parse(writes()[1].body).expectedUpdatedAt, laterRevision);
});

// Composer behavior is covered in the quotation composer suite.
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
  assert.ok(!document.querySelector("dialog[open]"));
  assert.ok(!button("Create custom package"));
  assert.deepEqual(writes(), []);
});

test("booking quotation history does not require an event-day query", async () => {
  scenario = { quote: quotation() };
  await render(Quotations, { admin: false, bookingId: "booking-1" });

  const query = new URLSearchParams(
    requests.find(({ path }) => path.endsWith("/quotations")).search,
  );

  assert.equal(query.has("eventDayId"), false);
  assert.match(container.textContent, /Booking total/);
  assert.deepEqual(writes(), []);
});

test("customer exact version displays both saved days and amounts", async () => {
  const old = quotation("superseded");
  old.id = "old-quote";
  old.totalAmountMinor = 4000;
  old.days[0].totalAmountMinor = 4000;
  old.days[0].items = [
    item,
    {
      ...item,
      id: "discount",
      type: "discount",
      name: "Courtesy discount",
      amountMinor: 1000,
    },
  ];
  old.days.push({
    ...old.days[0],
    id: "daily-2",
    eventDayId: "day-2",
    eventDate: "2099-07-09",
    items: [{ ...item, id: "second", name: "Second day" }],
  });
  scenario = { history: [old] };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: old.id,
  });
  assert.match(container.textContent, /Version 1/);
  assert.ok(container.querySelector('time[datetime="2099-07-08"]'));
  assert.ok(container.querySelector('time[datetime="2099-07-09"]'));
  assert.match(container.textContent, /Flowers/);
  assert.match(container.textContent, /Courtesy discount/);
  assert.match(container.textContent, /Second day/);
  assert.match(container.textContent, /₱40/);
  assert.match(container.textContent, /−₱10/);
  assert.ok(!button("Revise quotation"));
  assert.deepEqual(writes(), []);
});

test("unavailable exact quotation never displays another offer", async () => {
  scenario = { quote: quotation() };
  await render(Quotations, {
    admin: false,
    bookingId: "booking-1",
    quotationId: "other-quote",
  });
  assert.match(container.textContent, /quotation is unavailable/i);
  assert.doesNotMatch(container.textContent, /Flowers/);
  assert.deepEqual(writes(), []);
});

test("booking quotation history selects the latest and preserves previous items", async () => {
  const old = quotation("superseded");
  old.id = "old-quote";
  old.days[0].items = [{ ...item, name: "Old flowers" }];
  const latest = quotation();
  latest.id = "new-quote";
  latest.version = 2;
  latest.days[0].items = [{ ...item, name: "New flowers" }];
  scenario = { quote: latest, history: [old] };
  await render(Quotations, { admin: false, bookingId: "booking-1" });
  assert.match(container.textContent, /New flowers/);
  const select = container.querySelector('[aria-label="Quotation version"]');
  await act(async () => {
    select.value = old.id;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.match(container.textContent, /Old flowers/);
  await click("View latest version");
  assert.match(container.textContent, /New flowers/);
  assert.deepEqual(writes(), []);
});

test("manual request requires distinct dates and submits each selected day", async () => {
  const items = ["packages", "venues", "services"].map((collection) => ({
    collection,
    id: crypto.randomUUID(),
    name: collection,
    pricePesos: 100,
    description: "",
  }));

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

      if (path === "/v1/organizer-directory")
        return Promise.resolve(
          json({
            organizers: [
              { id: "00000000-0000-4000-8000-000000000001", slug: "organizer" },
            ],
          }),
        );

      if (path === "/v1/organizers/organizer/catalog")
        return Promise.resolve(json({ items }));

      if (path === "/v1/booking-requests")
        return Promise.resolve(json({ bookingRequest: { id: "saved" } }));
    },
  };
  sessionStorage.clear();
  const fields = {
    eventType: "Wedding",
    customEventType: "",
    contactName: "Ana Reyes",
    phoneNumber: "09171234567",
    budget: "",
    details: "",
    specialRequests: "",
    timeZone: "Asia/Manila",
    submissionKey: crypto.randomUUID(),
  };

  const days = ["2099-05-23", "2099-05-22"].map((date) => ({
    id: crypto.randomUUID(),
    date,
    guestCount: "25",
    notes: "",
    startsAt: date + "T09:00:00+08:00",
    endsAt: date + "T21:00:00+08:00",
    selections: {
      package: items[0],
      venue: items[1],
      services: [{ ...items[2], requestedHours: "1" }],
    },
  }));

  // Resume a prepared two-day request and try to give both days the same date.
  const { saveBookingDraft } = await server.ssrLoadModule(
    "/src/lib/services/booking-requests/booking-draft.ts",
  );
  saveBookingDraft(
    {
      item: null,
      fields: {
        ...fields,
        days: days.map((day) => ({
          key: day.id,
          date: day.date,
          guestCount: "25",
          notes: "",
          package: null,
          venue: null,
          services: [],
        })),
      },
      wizard: { fields, days },
    },
    "manual",
  );
  await render(BookingRequestDialog, {
    item: null,
    conversationId: "manual",
    resume: true,
    onClose() {},
  });
  await click("Continue");
  await click("Continue");
  await act(async () =>
    document.querySelectorAll(".schedule-day-toggle")[1].click(),
  );
  await act(async () =>
    document.querySelector('[aria-label^="Start date:"]').click(),
  );
  await click("23");
  assert.match(document.body.textContent, /different date/i);
  assert.deepEqual(writes(), []);
  await click("21");
  await click("Done");

  if (button("Continue")) await click("Continue");

  await click("Review request");
  await click("Submit booking request");
  const body = JSON.parse(writes()[0].body);
  assert.deepEqual(
    body.requestedDays.map(({ date }) => date),
    ["2099-05-23", "2099-05-21"],
  );
  assert.equal(body.conversationId, "manual");
  assert.match(document.body.textContent, /Booking request submitted/);
});

test("scheduled event days remain in a revisable booking quotation", async () => {
  scenario = { quote: quotation() };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    organizerId: "org",
    days: [
      { id: "day-1", date: "2099-07-08", status: "scheduled" },
      { id: "day-2", date: "2099-07-09", status: "requested" },
    ],
  });
  assert.match(container.textContent, /Booking total/);
  assert.ok(button("Revise quotation"));
  assert.deepEqual(writes(), []);
});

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
  assert.ok(!button("Save private package"));
  scenario.conflict = false;
  await click("Refresh booking");
  assert.equal(refreshes, 1);
  assert.equal(writes().length, 1);
  assert.ok(button("Create custom package"));
});

test("admin exact version reads booking history without a day filter", async () => {
  const previous = quotation("superseded");
  previous.id = "old-quote";
  previous.days[0].items = [{ ...item, name: "Historical flowers" }];
  const latest = { ...quotation(), id: "new-quote", version: 2 };
  scenario = { quote: latest, history: [previous] };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    quotationId: previous.id,
  });
  assert.match(container.textContent, /Historical flowers/);

  const query = new URLSearchParams(
    requests.find(({ path }) => path.endsWith("/quotations")).search,
  );

  assert.equal(query.get("quotationId"), previous.id);
  assert.equal(query.has("eventDayId"), false);
  assert.deepEqual(writes(), []);
});

test("admin follows an undecided quotation day to the shared decision UI", async () => {
  const day = quotedDay("2099-07-08", { status: "requested", guestCount: 20 });

  const booking = {
    ...submittedBooking,
    eventDays: [day],
    id: "booking-1",
    organizerId: "org",
    status: "under_review",
    timeZone: "Asia/Manila",
    createdAt: time,
    updatedAt: time,
  };

  const workflow = {
    days: [day],
    dayDecisions: [
      { eventDayId: day.id, confirmedAt: null, blockedReason: null },
    ],
    canManageDays: true,
    bookingTimeZone: booking.timeZone,
    revision: 1,
    bookingRevision: time,
  };

  scenario = {
    intercept(path, method) {
      if (path === "/v1/admin/booking-requests/booking-1")
        return Promise.resolve(json({ bookingRequest: booking }));

      if (path.endsWith("/quotations/prepare"))
        return Promise.resolve(
          json({
            preparation: {
              bookingRequestId: booking.id,
              eventDayId: day.id,
              items: [],
              blockers: [],
              agreedAmountMinor: null,
              draft: null,
            },
          }),
        );

      if (path.endsWith("/quotations/comparison"))
        return Promise.resolve(json(null));

      if (path.endsWith("/workflow")) {
        if (method === "POST") workflow.dayDecisions[0].confirmedAt = time;

        return Promise.resolve(json(workflow));
      }

      return null;
    },
  };
  await render(BookingRequestPage, { bookingRequestId: booking.id });
  await click("Quotation");
  await click("Prepare quotation");
  assert.match(container.textContent, /before sending/);
  await click("Open Planning");
  assert.match(container.textContent, /Can you take this day/);
  assert.ok(!container.querySelector(".planning-day-editor"));
  await click("Confirm day");
  assert.match(container.textContent, /You confirmed this day/);
  assert.deepEqual(JSON.parse(writes()[0].body).action, {
    kind: "confirm_day",
    eventDayId: day.id,
  });
});

test("quotation editing reports its active stage and clears it when returning", async () => {
  const stages = [];
  scenario = { quote: quotation() };
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    organizerId: "org",
    days: [{ id: "day-1", date: "2099-07-08", status: "scheduled" }],
    onEditingChange: (editing) => stages.push(editing),
  });
  assert.equal(stages.at(-1), false);
  await click("Revise quotation");
  assert.equal(stages.at(-1), true);
  await click("Back to sent quotation");
  assert.equal(stages.at(-1), false);
});

test("admin host venue draft", async () => {
  const day = quotedDay("2099-07-08", { status: "requested", guestCount: 20 });
  const booking = {
    ...submittedBooking,
    eventDays: [day],
    id: "booking-1",
    organizerId: "org",
    status: "under_review",
    timeZone: "Asia/Manila",
    createdAt: time,
    updatedAt: time,
  };
  const workflow = {
    days: [day],
    dayDecisions: [
      { eventDayId: day.id, confirmedAt: null, blockedReason: null },
    ],
    canManageDays: true,
    bookingTimeZone: booking.timeZone,
    revision: 1,
    bookingRevision: time,
  };
  scenario = {
    intercept(path, method) {
      if (path === "/v1/admin/booking-requests/booking-1")
        return Promise.resolve(json({ bookingRequest: booking }));

      if (path.endsWith("/quotations/prepare"))
        return Promise.resolve(
          json({
            preparation: {
              bookingRequestId: booking.id,
              eventDayId: day.id,
              items: [],
              blockers: [],
              agreedAmountMinor: null,
              draft: null,
            },
          }),
        );

      if (path.endsWith("/quotations/comparison"))
        return Promise.resolve(json(null));

      if (path.endsWith("/workflow")) return Promise.resolve(json(workflow));

      if (path.endsWith("/catalog"))
        return Promise.resolve(json({ items: [], nextCursor: null }));

      return null;
    },
  };
  await render(BookingRequestPage, { bookingRequestId: booking.id });
  await click("Quotation");
  await click("Prepare quotation");
  await click("Open Planning");
  await click("Edit day selections");
  await click("Change venue");
  assert.ok(button("No venue"));
  assert.ok(button("External venue"));
  await click("External venue");
  await click("Save venue");
  assert.ok(document.querySelector('[aria-invalid="true"]'));
  await click("Cancel");
  await click("Change venue");
  await click("External venue");

  for (const [label, value] of [
    ["Venue name", "Draft venue"],
    ["Venue address", "Draft address"],
  ]) {
    let field = [...document.querySelectorAll("input")].find(
      (x) =>
        x.id &&
        document
          .querySelector(`label[for="${x.id}"]`)
          ?.textContent.includes(label),
    );

    assert.ok(field, label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
      field.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  }

  await click("Save venue");
  assert.match(container.textContent, /Draft venue/);
  await click("Change venue");
  await click("No venue");
  assert.match(container.textContent, /No venue/);
  await click("Cancel");
  await click("Discard changes");
  assert.ok(button("Edit day selections"));
  assert.deepEqual(writes(), []);
});
