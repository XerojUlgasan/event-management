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
  InquiryQuotations,
  Quotations,
  BookingPackage,
  BookingList,
  BookingRequestDialog,
  CalendarPage,
  BookingRequestPage,
  BookingOfferAddons;
let root, container, requests, scenario;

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

const quoteScope = (fields = {}) => ({
  eventType: "Reception",
  timeZone: "Asia/Manila",
  days: [],
  guestCount: 100,
  packageName: "Reception",
  services: [],
  commitments: null,
  terms: null,
  ...fields,
});

const item = {
  id: "item-1",
  direction: "add",
  kind: "addition",
  description: "Flowers",
  amountMinor: 5000,
  serviceId: null,
};

const quotation = (status = "sent") => ({
  id: "quote-1",
  bookingRequestId: "booking-1",
  version: 1,
  currency: "PHP",
  baseAmountMinor: 100000,
  totalAmountMinor: 105000,
  status,
  createdBy: "admin",
  createdAt: time,
  updatedAt: time,
  sentAt: status === "sent" ? time : null,
  supersededAt: null,
  offeredPackageId: "package-1",
  adjustmentsReviewed: true,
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
  const path = new URL(url).pathname;
  const method = options.method ?? "GET";
  requests.push({ path, method, body: options.body });

  if (scenario.intercept) {
    const result = scenario.intercept(path, method, options);

    if (result) return result;
  }

  if (method !== "GET") {
    if (scenario.conflict)
      return Promise.resolve(json({ error: "Request changed" }, 409));

    const body = JSON.parse(options.body);

    if (path.endsWith("/quotations/send")) {
      const previous = scenario.quote;
      const baseAmountMinor = scenario.baseAmountMinor ?? 100000;
      const items = [...(scenario.addons ?? []), ...body.items];

      const delivered = {
        ...quotation(),
        id: "sent-" + (previous?.version ?? 0),
        version: (previous?.version ?? 0) + 1,
        previousQuotationId: previous?.id ?? null,
        revisionReason: body.revisionReason,
        baseAmountMinor,
        totalAmountMinor: items.reduce(
          (total, line) =>
            total + line.amountMinor * (line.direction === "deduct" ? -1 : 1),
          baseAmountMinor,
        ),
        scope: scenario.scope,
        items,
      };

      scenario.quote = delivered;

      if (previous) {
        scenario.history = [
          { ...previous, status: "superseded", supersededAt: time },
          ...(scenario.history ?? []),
        ];
      }

      return Promise.resolve(json({ quotation: delivered }));
    }

    if (path.includes("/custom-package/addons/")) {
      const addonId = path.split("/").at(-1);
      scenario.packageUpdatedAt = laterRevision;
      scenario.bookingUpdatedAt = laterRevision;
      let addonServices = [];

      if (method === "DELETE") {
        scenario.addons = scenario.addons.filter((line) => line.id !== addonId);
      } else {
        const updated = scenario.addons.find((line) => line.id === addonId);

        updated.addon.source = {
          ...updated.addon.source,
          fixedPriceMinor:
            body.fixedPricePesos === null ? null : body.fixedPricePesos * 100,
          includedHours: body.includedHours,
          hourlyRateMinor: body.hourlyRatePesos * 100,
        };
        addonServices = [
          {
            id: scenario.uppercaseId ? updated.id.toUpperCase() : updated.id,
            serviceId: updated.serviceId,
            fixedPricePesos: body.fixedPricePesos,
            includedHours: body.includedHours,
            hourlyRatePesos: body.hourlyRatePesos,
            service: { name: updated.description },
          },
        ];
      }

      return Promise.resolve(
        json({
          package: {
            id: "package-1",
            updatedAt: scenario.packageUpdatedAt,
            price: { amountMinor: scenario.baseAmountMinor ?? 100000 },
            addonServices,
          },
          bookingRequest: { updatedAt: scenario.bookingUpdatedAt },
        }),
      );
    }

    return Promise.resolve(json({ bookingRequest: { updatedAt: time } }));
  }

  if (path.endsWith("/quotations/prepare")) {
    const currentOffer = scenario.quote?.sentAt ? scenario.quote : null;

    return Promise.resolve(
      json({
        preparation: {
          bookingRequestId: path.split("/").at(-3),
          packageId: "package-1",
          expectedBookingUpdatedAt: scenario.bookingUpdatedAt ?? time,
          expectedPackageUpdatedAt: scenario.packageUpdatedAt ?? time,
          currentOffer: currentOffer
            ? { id: currentOffer.id, updatedAt: currentOffer.updatedAt }
            : null,
          baseAmountMinor: scenario.baseAmountMinor ?? 100000,
          scope: scenario.scope,
          expectedScopeRevision: scenario.scopeRevision,
          blockers: scenario.blockers,
          items: [
            ...(scenario.addons ?? []),
            ...(currentOffer?.items ?? []).filter((line) => !line.addon),
          ],
        },
      }),
    );
  }

  if (path.endsWith("/quotations")) {
    const q = scenario.quote;
    const rows = [...(q?.sentAt ? [q] : []), ...(scenario.history ?? [])];
    const exact = new URL(url).searchParams.get("quotationId");

    return Promise.resolve(
      json({
        quotations: exact ? rows.filter((line) => line.id === exact) : rows,
        currentOffer: q?.sentAt ? q : null,
        nextCursor: null,
      }),
    );
  }

  if (path === "/v1/quotations/quote-1")
    return Promise.resolve(json({ quotation: scenario.quote }));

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
  ({ Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  ));
  ({ InquiryQuotations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryQuotations.tsx",
  ));
  ({ BookingOfferAddons } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingOfferAddons.tsx",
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
  assert.match(container.textContent, /Garden package/);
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
    assert.match(
      dialog.textContent,
      /Original request.*Guest count22.*Original Garden.*West hall/,
    );
    assert.match(dialog.textContent, /Agreed details.*Guest count30/);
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

test("open package selector and editor disappear when eligibility changes", async () => {
  scenario = {};
  await render(BookingPackage, {
    id: "booking-1",
    admin: true,
    editable: true,
  });
  await click("Choose catalog package");
  assert.ok(button("Assign package"));
  await render(
    BookingPackage,
    { id: "booking-1", admin: true, editable: false },
    false,
  );
  assert.equal(button("Assign package"), undefined);
  assert.equal(button("Create custom package"), undefined);
  assert.equal(writes().length, 0);
  await render(
    BookingPackage,
    { id: "booking-1", admin: true, editable: true },
    false,
  );
  await click("Create custom package");
  assert.ok(container.querySelector("dialog"));
  await render(
    BookingPackage,
    { id: "booking-1", admin: true, editable: false },
    false,
  );
  assert.equal(container.querySelector("dialog"), null);
  assert.equal(writes().length, 0);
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

test("catalog assignment conflict requires a booking refresh before retry", async () => {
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
  await click("Choose catalog package");
  const select = container.querySelector("select");
  await act(async () => {
    select.value = "catalog-1";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click("Assign package");
  assert.equal(writes().length, 1);
  assert.equal(button("Assign package"), undefined);
  assert.match(container.textContent, /Refresh the booking before retrying/);
  scenario.conflict = false;
  await click("Refresh booking");
  assert.equal(refreshes, 1);
  assert.equal(writes().length, 1);
  await click("Choose catalog package");
  assert.ok(button("Assign package"));
});

test("closed booking preserves sent offer and expandable superseded history", async () => {
  scenario = {
    quote: quotation("sent"),
    history: [
      {
        ...quotation("superseded"),
        id: "old-quote",
        version: 0,
        sentAt: time,
        supersededAt: time,
        items: [{ ...item, description: "Earlier flowers" }],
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
    element.textContent.includes("Version 0"),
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

const addonItem = (addon = {}) => ({
  id: "5a3eac5e-a281-4a1c-8ce1-a42922224011",
  direction: "add",
  kind: "addition",
  description: "Extra lighting",
  serviceId: "service-1",
  amountMinor: 20000,
  addon: {
    source: {
      packageId: "package-1",
      addonId: "5a3eac5e-a281-4a1c-8ce1-a42922224011",
      fixedPriceMinor: 20000,
      includedHours: 2,
      hourlyRateMinor: 5000,
    },
    fixedPriceOverrideMinor: null,
    hourlyRateOverrideMinor: null,
    hours: 0,
    ...addon,
  },
});

const hourlyItem = () => {
  const fixed = addonItem();
  const id = "439e6501-048d-4337-8161-56801bb37bbb";

  return {
    ...fixed,
    id,
    serviceId: "service-2",
    description: "Sound system",
    amountMinor: null,
    addon: {
      ...fixed.addon,
      source: {
        ...fixed.addon.source,
        addonId: id,
        fixedPriceMinor: null,
        includedHours: null,
      },
      hours: null,
    },
  };
};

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

async function renderAdmin(props = {}) {
  await render(Quotations, {
    admin: true,
    bookingId: "booking-1",
    bookingStatus: "under_review",
    ...props,
  });
}

function inquiryQuote(requestedServices) {
  return {
    booking: {
      id: "booking-1",
      status: "under_review",
      packageId: "package-1",
      inquiryDetails: { guestCount: 200, package: null, venue: null },
      agreedDetails: {},
      resolvedDetails: { guestCount: 200 },
      requestedServices,
      updatedAt: time,
    },
    catalogPreview: { packagePhotoUrl: "/package.jpg", services: [] },
    includedServices: new Set(),
    organizer: { id: "organizer-1", slug: "test-organizer" },
    onChanged: () => {},
  };
}

test("inquiry shows the sent scope and separates outstanding requests from quoted services", async () => {
  const context = inquiryQuote([
    { serviceId: "service-1", name: "Lighting" },
    { serviceId: "service-2", name: "Flowers" },
    { serviceId: "service-3", name: "Sound system" },
    { serviceId: "service-4", name: "Staging", origin: "admin" },
    { serviceId: "service-5", name: "Photography" },
  ]);
  scenario = {
    quote: {
      ...quotation(),
      items: [addonItem()],
      totalAmountMinor: 120000,
      scope: quoteScope({
        days: [
          quotedDay("2027-06-12", {
            services: [
              { serviceId: "service-5", name: "Photography", hours: 4 },
            ],
          }),
        ],
        services: ["Flowers"],
      }),
    },
  };
  await renderAdmin({ inquiryQuote: context });
  const summary = container.querySelector(".inquiry-quote");
  assert.match(summary.querySelector("strong").textContent, /1,200/);
  assert.match(summary.textContent, /Reception.*100 guests/);
  assert.ok(summary.querySelector(".inquiry-quote-package img"));
  assert.equal(summary.querySelector("details").open, false);
  assert.match(summary.querySelector("details").textContent, /Extra lighting/);
  assert.equal(
    summary.querySelector(".inquiry-quote-extras ul").textContent,
    "Sound system",
  );
  assert.equal(button("Add Sound system"), undefined);
  assert.ok(button("Revise quote"));
  await click("Revise quote");
  assert.ok(button("Add Sound system"));
  assert.equal(container.querySelector(".inquiry-quote"), null);
  await click("Cancel");
  assert.ok(button("Revise quote"));
  assert.equal(writes().length, 0);
});

test("saving a booking add-on refreshes the revision without changing the sent total", async () => {
  const service = {
    id: "request-1",
    serviceId: "service-1",
    name: "Lighting",
    hours: 2,
    catalogPricing: {
      fixedPricePesos: 200,
      includedHours: 2,
      hourlyRatePesos: 50,
    },
  };
  const context = inquiryQuote([service]);
  const path = "/v1/organizer-operations/inquiries/booking-1";
  let booking = context.booking;
  let saved;
  context.onChanged = (updated) => {
    saved = updated;
  };
  scenario = {
    quote: {
      ...quotation(),
      offeredPackageId: "another-package",
      scope: quoteScope({ packageName: "Custom reception" }),
      items: [],
      totalAmountMinor: 100000,
    },
    intercept: (url, method) => {
      if (url === path && method === "GET")
        return Promise.resolve(json({ bookingRequest: booking }));

      if (url !== path + "/addons/request-1" || method !== "PATCH") return null;

      scenario.addons = [addonItem()];
      scenario.bookingUpdatedAt = laterRevision;
      booking = {
        ...booking,
        updatedAt: laterRevision,
        requestedServices: [
          { ...service, offer: { ...service.catalogPricing, totalHours: 2 } },
        ],
      };

      return Promise.resolve(json({ bookingRequest: booking }));
    },
  };
  await renderAdmin({
    organizerId: context.organizer.id,
    inquiryQuote: context,
  });
  assert.equal(container.querySelector(".inquiry-quote-package img"), null);
  await click("Revise quote");
  const reason = await change("Reason for the revision", "Add lighting");
  await click("Add Lighting");
  await click("Save add-on");
  assert.equal(saved.updatedAt, laterRevision);
  assert.equal(reason.value, "Add lighting");
  assert.match(
    container.querySelector(".quotation-math-grand").textContent,
    /1,200/,
  );
  assert.equal(container.querySelector(".booking-addon-amount"), null);
  assert.match(
    container.querySelector(".quotation-charge-list").textContent,
    /Extra lighting.*\+₱200\.00/,
  );
  await click("Cancel");
  assert.match(
    container.querySelector(".inquiry-quote-total").textContent,
    /1,000/,
  );
  assert.equal(writes().length, 1);
});

test("read-only legacy quotes do not borrow the current package or offer editing", async () => {
  scenario = { quote: quotation() };
  await renderAdmin({
    readOnly: true,
    inquiryQuote: inquiryQuote([{ serviceId: "service-1", name: "Lighting" }]),
  });
  assert.equal(container.querySelector(".inquiry-quote-package"), null);
  assert.match(container.textContent, /Check the quote details/);
  assert.equal(button("Revise quote"), undefined);
  assert.equal(button("Add Lighting"), undefined);
  assert.equal(writes().length, 0);
});

for (const status of [...openStatuses, ...closedStatuses]) {
  test(`quotation actions honor the ${status} booking status`, async () => {
    scenario = { quote: quotation() };
    await renderAdmin({ bookingStatus: status });
    assert.match(container.textContent, /Flowers/);

    if (openStatuses.includes(status)) {
      await click("Revise this offer");
      assert.ok(button("Send"));
      assert.equal(button("Send").disabled, true);
      assert.ok(button("Cancel"));
      assert.equal(button("Save adjustments"), undefined);
      assert.doesNotMatch(container.textContent, /Draft/);
    } else {
      assert.match(container.textContent, new RegExp(`request is ${status}`));
      assert.equal(button("Revise this offer"), undefined);
      assert.equal(button("Prepare quotation"), undefined);
    }

    assert.equal(writes().length, 0);
  });
}

test("missing proposal blocks preparation", async () => {
  scenario = {};
  await renderAdmin({ proposalAvailable: false });
  assert.match(container.textContent, /Prepare or choose a package/);
  assert.equal(button("Prepare quotation"), undefined);
  assert.equal(writes().length, 0);
});

test("booking add-on edits save pricing and total hours through booking API", async () => {
  const service = {
    id: "addon-1",
    serviceId: "service-1",
    name: "Lighting",
    hours: 2,
    notes: null,
    included: false,
    updatedAt: time,
    offer: {
      fixedPricePesos: 200,
      includedHours: 2,
      hourlyRatePesos: 50,
      totalHours: 3,
    },
  };
  const booking = {
    id: "booking-1",
    status: "under_review",
    updatedAt: time,
    requestedServices: [service],
  };
  let saved;
  scenario = {
    intercept: (path, method) =>
      path.endsWith("/addons/addon-1") && method === "PATCH"
        ? Promise.resolve(
            json({ bookingRequest: { ...booking, updatedAt: laterRevision } }),
          )
        : null,
  };
  await render(BookingOfferAddons, {
    booking,
    onChanged: (next) => {
      saved = next;
    },
  });
  await click("Edit Lighting");
  await change("Total hours", "5");
  await change("Fixed price", "250");
  await render(
    BookingOfferAddons,
    {
      booking: { ...booking, updatedAt: laterRevision },
      onChanged: (next) => {
        saved = next;
      },
    },
    false,
  );
  await click("Save add-on");
  assert.deepEqual(JSON.parse(writes()[0].body), {
    expectedBookingUpdatedAt: time,
    totalHours: 5,
    pricing: { fixedPricePesos: 250, includedHours: 2, hourlyRatePesos: 50 },
  });
  assert.equal(saved.updatedAt, laterRevision);
});

test("request-only service is offered by its row and removal uses booking revision", async () => {
  const service = {
    id: "request-1",
    serviceId: "service-1",
    name: "Lighting",
    hours: 3,
    notes: null,
    included: false,
    updatedAt: time,
    catalogPricing: {
      fixedPricePesos: null,
      includedHours: null,
      hourlyRatePesos: 50,
    },
  };
  const booking = {
    id: "booking-1",
    status: "under_review",
    updatedAt: time,
    requestedServices: [service],
  };
  scenario = {
    intercept: (path, method) =>
      path.endsWith("/addons/request-1") && method === "PATCH"
        ? Promise.resolve(json({ bookingRequest: booking }))
        : null,
  };
  await render(BookingOfferAddons, { booking, onChanged: () => {} });
  await click("Add Lighting");
  await click("Save add-on");
  assert.equal(
    writes()[0].path,
    "/v1/admin/booking-requests/booking-1/addons/request-1",
  );
  assert.equal(JSON.parse(writes()[0].body).totalHours, 3);
});

for (const catalogRate of [null, 50]) {
  test(`organizer can offer a requested service with catalog hourly rate ${catalogRate}`, async () => {
    const organizer = { id: "organizer-1", slug: "test-organizer" };
    const service = {
      id: "request-1",
      serviceId: "service-1",
      name: "Lighting",
      hours: 3,
      notes: null,
      included: false,
      updatedAt: time,
    };
    const booking = {
      id: "booking-1",
      status: "under_review",
      updatedAt: time,
      requestedServices: [service],
    };
    const updatePath =
      "/v1/organizer-operations/inquiries/booking-1/addons/request-1";
    scenario = {
      intercept: (path, method, options) => {
        if (path === "/v1/admin/organizer-catalog" && method === "GET") {
          assert.equal(options.headers["X-Organizer-Slug"], organizer.slug);

          return Promise.resolve(
            json({
              items: [
                {
                  id: service.serviceId,
                  collection: "services",
                  archivedAt: null,
                  pricePesos: null,
                  includedHours: null,
                  hourlyRatePesos: catalogRate,
                },
              ],
            }),
          );
        }

        if (path === updatePath && method === "PATCH") {
          assert.equal(options.headers["X-Organizer-Id"], organizer.id);

          return Promise.resolve(json({ bookingRequest: booking }));
        }

        return null;
      },
    };
    await render(BookingOfferAddons, {
      booking,
      organizer,
      onChanged: () => {},
    });
    await click("Add Lighting");

    const rateInput = document.querySelector("dialog[open] input[required]");
    assert.ok(rateInput, "The add-on pricing form opens");
    assert.equal(
      rateInput.value,
      catalogRate === null ? "" : String(catalogRate),
    );

    if (catalogRate === null) {
      await click("Save add-on");
      assert.equal(writes().length, 0);
      await change("Hourly rate", "75");
    }

    await click("Save add-on");
    assert.equal(writes().length, 1);
    assert.equal(writes()[0].path, updatePath);
    assert.deepEqual(JSON.parse(writes()[0].body), {
      expectedBookingUpdatedAt: time,
      totalHours: 3,
      pricing: {
        fixedPricePesos: null,
        includedHours: null,
        hourlyRatePesos: catalogRate ?? 75,
      },
    });
  });
}

test("preparation shows server-owned add-ons and cancellation writes nothing", async () => {
  scenario = { addons: [addonItem(), hourlyItem()] };
  await renderAdmin();
  await click("Prepare quotation");
  assert.match(container.textContent, /Extra lighting/);
  assert.match(container.textContent, /Sound system/);
  assert.equal(
    container.querySelector('[aria-label="Extra hours for Extra lighting"]'),
    null,
  );
  assert.equal(button("Send").disabled, true);
  await click("Cancel");
  assert.equal(writes().length, 0);
});

test("canceling a prepared revision keeps the prior offer and drops its local reason", async () => {
  scenario = { quote: quotation() };
  await renderAdmin();
  await click("Revise this offer");
  await change("Reason for the revision", "Customer requested changes");
  assert.equal(button("Send").disabled, false);
  await click("Cancel");
  assert.match(container.textContent, /Quote total · Version 1/);
  assert.doesNotMatch(container.textContent, /Earlier versions/);
  assert.equal(writes().length, 0);
  await click("Revise this offer");
  assert.equal(container.querySelector("textarea").value, "");
});

test("open quotation composer closes when its booking closes", async () => {
  scenario = { quote: quotation() };
  await renderAdmin();
  await click("Revise this offer");
  await change("Reason for the revision", "Customer requested changes");
  await render(
    Quotations,
    { admin: true, bookingId: "booking-1", bookingStatus: "cancelled" },
    false,
  );
  assert.match(container.textContent, /Quote total · Version 1/);
  assert.equal(button("Send"), undefined);
  assert.equal(writes().length, 0);
});

test("exact-version admin message displays the requested delivered version", async () => {
  const previous = {
    ...quotation("superseded"),
    sentAt: time,
    supersededAt: time,
    id: "previous",
    items: [{ ...item, description: "Earlier flowers" }],
  };
  scenario = { quote: { ...quotation(), version: 2 }, history: [previous] };
  await renderAdmin({ quotationId: previous.id });
  assert.match(container.textContent, /Earlier flowers/);
  assert.match(container.textContent, /Superseded/);
  assert.doesNotMatch(container.textContent, /Version 2/);
  assert.equal(button("Revise this offer"), undefined);
  assert.equal(button("Send"), undefined);
});

test("latest delivered legacy fallback is the current offer", async () => {
  scenario = {
    quote: { ...quotation("superseded"), sentAt: time, supersededAt: time },
  };
  await renderAdmin();
  assert.match(container.textContent, /Current offer/);
  assert.doesNotMatch(container.textContent, /Replaced by a newer version/);
  assert.ok(button("Revise this offer"));
});

test("send includes only manual adjustments alongside server-owned add-ons", async () => {
  scenario = { addons: [addonItem()] };
  await renderAdmin();
  await click("Prepare quotation");
  await click("Add fee or discount");
  await change("Description", "Delivery fee");
  await change("Amount (PHP)", "50");
  await click("Apply");
  await click("Send");
  const sent = JSON.parse(writes()[0].body);
  assert.equal(sent.items.length, 1);
  assert.equal(sent.items[0].description, "Delivery fee");
  assert.equal(sent.items[0].serviceId, null);
  assert.equal(sent.items[0].addon, undefined);
});

test("prepare quotation shows each add-on once, without the booking editor", async () => {
  scenario = { addons: [addonItem({ totalHours: 3 })] };
  await renderAdmin();
  await click("Prepare quotation");
  assert.match(container.textContent, /Extra lighting/);
  assert.match(container.textContent, /3 hours/);
  assert.doesNotMatch(container.textContent, /for 2 hours/);
  assert.doesNotMatch(container.textContent, /Booking add-ons/);
  assert.doesNotMatch(container.textContent, /Additional requests/);
  assert.equal(button("Edit Extra lighting"), undefined);
  await click("Add fee or discount");
  await change("Description", "Delivery fee");
  await change("Amount (PHP)", "50");
  await click("Apply");
  assert.match(container.textContent, /Delivery fee/);
  await click("Send");
  const sent = JSON.parse(writes().at(-1).body);
  assert.equal(sent.items.length, 1);
  assert.equal(sent.items[0].description, "Delivery fee");
});

test("a successful replay of a superseded offer waits for the authoritative latest offer", async () => {
  const superseded = {
    ...quotation("superseded"),
    id: "replayed-offer",
    version: 2,
    sentAt: time,
    supersededAt: laterRevision,
  };

  const latest = { ...quotation(), id: "latest-offer", version: 3 };

  let retry = false;
  let completeRefresh;
  scenario = {
    quote: quotation(),
    intercept: (path, method) => {
      if (method === "POST" && path.endsWith("/send"))
        return Promise.resolve(
          retry
            ? json({ quotation: superseded })
            : json({ error: "Response lost" }, 503),
        );

      if (retry && method === "GET" && path.endsWith("/quotations"))
        return new Promise((resolve) => {
          completeRefresh = resolve;
        });

      return null;
    },
  };
  await renderAdmin();
  await click("Revise this offer");
  await change("Reason for the revision", "Adjust the offer");
  await click("Send");
  retry = true;
  await click("Send");

  assert.deepEqual(JSON.parse(writes()[1].body), JSON.parse(writes()[0].body));
  assert.match(
    container.querySelector(".quotation-offer-hero").textContent,
    /Version 1/,
  );
  assert.match(container.textContent, /Loading quotations/);
  assert.equal(button("Send"), undefined);

  await act(async () =>
    completeRefresh(
      json({
        quotations: [latest, superseded],
        currentOffer: latest,
        nextCursor: null,
      }),
    ),
  );
  assert.match(
    container.querySelector(".quotation-offer-hero").textContent,
    /Version 3/,
  );
  assert.match(container.textContent, /Version 2 · Superseded/);
});

test("double-click send submits one request while the first response is pending", async () => {
  let complete;
  scenario = {
    intercept: (path) =>
      path.endsWith("/send")
        ? new Promise((resolve) => {
            complete = resolve;
          })
        : null,
  };
  await renderAdmin();
  await click("Prepare quotation");
  const send = button("Send");

  await act(async () => {
    send.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    send.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  assert.equal(writes().length, 1);
  assert.equal(button("Sending…").disabled, true);
  assert.equal(button("Cancel").disabled, true);
  await act(async () => complete(json({ error: "Try later" }, 503)));
});

test("canceling a pending preparation ignores its late response", async () => {
  let complete;
  scenario = {
    intercept: (path) =>
      path.endsWith("/prepare")
        ? new Promise((resolve) => {
            complete = resolve;
          })
        : null,
  };
  await renderAdmin();
  await click("Prepare quotation");
  await click("Cancel");
  await act(async () =>
    complete(json({ error: "Late preparation failure" }, 500)),
  );
  await flush();
  assert.ok(button("Prepare quotation"));
  assert.doesNotMatch(document.body.textContent, /Late preparation failure/);
  assert.equal(writes().length, 0);
});

for (const mode of ["unknown", "resumed", "multiple"]) {
  test(`manual booking submits ${mode} dates without a duration prompt`, async () => {
    scenario = {
      intercept(path) {
        if (path === "/v1/me")
          return Promise.resolve(
            json({ role: "customer", displayName: "Ana Reyes" }),
          );

        if (path === "/v1/booking-requests")
          return Promise.resolve(json({ bookingRequest: { id: "saved" } }));
      },
    };

    if (mode === "resumed") {
      sessionStorage.setItem(
        "clemora-booking-draft",
        JSON.stringify({
          item: { id: "package", updatedAt: "2026-01-01", maxGuests: 50 },
          fields: {
            eventType: "Wedding",
            dates: ["2099-05-23"],
            dateFlexible: true,
            datePreference: "Late May",
            contactName: "Ana Reyes",
            phoneNumber: "9171234567",
            specialRequests: "Garden seating",
          },
        }),
      );
    }

    await render(BookingRequestDialog, {
      item: null,
      resume: mode === "resumed",
      conversationId: "manual",
      onClose() {},
    });

    if (mode === "resumed") {
      assert.match(document.body.textContent, /Late May/);
      assert.match(document.body.textContent, /Garden seating/);
    } else {
      await change("Event type", "Wedding");
      assert.doesNotMatch(
        document.body.textContent,
        /Event duration|My date is flexible|Preferred dates or months/,
      );
      assert.equal(document.querySelector('[type="date"]').required, false);

      if (mode === "multiple") {
        await change("Event date", "2099-05-23");
        await click("Add another date");
        await click("Continue");
        assert.match(document.body.textContent, /Choose a valid date/);
        await click("Remove event date 2");
        assert.equal(document.querySelectorAll('[type="date"]').length, 1);
        await click("Add another date");
        await change("Event date 2", "2099-05-23");
        await click("Continue");
        assert.match(document.body.textContent, /different date for each day/);
        await change("Event date 2", "2099-05-21");
      }

      await click("Continue");
      await change("Mobile number", "9171234567");
      await click("Continue");
      await click("Review request");
    }

    assert.match(
      document.body.textContent,
      mode === "multiple" ? /2099-05-21, 2099-05-23/ : /Date not provided/,
    );
    await click("Submit request");
    const body = JSON.parse(writes()[0].body);
    assert.deepEqual(
      body.requestedDays,
      mode === "multiple"
        ? [{ date: "2099-05-21" }, { date: "2099-05-23" }]
        : [],
    );
    assert.ok(!("dateFlexible" in body));
    assert.ok(!("datePreference" in body));
    assert.ok(!("savedDateNote" in body));

    if (mode === "resumed")
      assert.equal(body.specialRequests, "Garden seating");

    assert.ok(!("durationMode" in body));
    assert.equal(body.conversationId, "manual");
    assert.match(
      document.body.textContent,
      /Your booking request has been submitted/,
    );
  });
}

test("included services and custom requests keep their own notes without a duplicate offer", async () => {
  const booking = {
    id: "booking-1",
    status: "under_review",
    updatedAt: time,
    requestedServices: [
      {
        id: "included-request",
        serviceId: "lighting",
        name: "Lighting",
        hours: 3,
        notes: "Warm tones",
        included: true,
      },
      {
        id: "custom-request",
        serviceId: null,
        name: "Shuttle",
        hours: null,
        notes: "Step-free access",
        included: false,
      },
    ],
  };
  await render(BookingOfferAddons, { booking, onChanged() {} });
  const rows = container.querySelectorAll(".booking-addon-row");
  assert.match(
    rows[0].textContent,
    /Lighting.*Included in package.*Warm tones/,
  );
  assert.match(rows[1].textContent, /Shuttle.*For review.*Step-free access/);
  assert.equal(button("Add Lighting"), undefined);
  assert.equal(button("Add Shuttle"), undefined);
  assert.equal(writes().length, 0);
});

test("an organizer prices a new service from its own active catalog only", async () => {
  const organizer = { id: "organizer-1", slug: "test-organizer" };
  const booking = {
    id: "booking-1",
    status: "under_review",
    updatedAt: time,
    requestedServices: [],
  };
  const lighting = {
    id: "lighting",
    name: "Lighting",
    collection: "services",
    description: "Event lights",
    publishedAt: time,
    archivedAt: null,
    pricePesos: null,
    includedHours: null,
    hourlyRatePesos: 50,
  };
  scenario = {
    intercept(path, method, options) {
      if (path === "/v1/admin/organizer-catalog") {
        assert.equal(options.headers["X-Organizer-Slug"], organizer.slug);

        return Promise.resolve(
          json({
            items: [
              lighting,
              {
                ...lighting,
                id: "hidden",
                name: "Unpublished",
                publishedAt: null,
              },
              { ...lighting, id: "included", name: "Included" },
              {
                ...lighting,
                id: "archived",
                name: "Archived",
                archivedAt: time,
              },
            ],
          }),
        );
      }

      if (path.endsWith("/addons") && method === "POST") {
        assert.equal(options.headers["X-Organizer-Id"], organizer.id);

        return Promise.resolve(json({ bookingRequest: booking }));
      }
    },
  };
  await render(BookingOfferAddons, {
    booking,
    organizer,
    includedServices: new Set(["included"]),
    onChanged() {},
  });
  await click("Add service");
  await flush();
  const dialog = document.querySelector("dialog[open]");
  assert.doesNotMatch(dialog.textContent, /Unpublished|Included|Archived/);
  const option = dialog.querySelector(".pe-reference-option");
  assert.match(option.textContent, /Lighting/);
  await act(async () => option.click());
  await change("Total hours", "4");
  await click("Save add-on");
  assert.equal(
    writes()[0].path,
    "/v1/organizer-operations/inquiries/booking-1/addons",
  );
  assert.equal(JSON.parse(writes()[0].body).serviceId, "lighting");
});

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

test("quotation preparation keeps the original intake separate from current day scope", async () => {
  scenario = {
    scope: quoteScope({ guestCount: 30, days: [quotedDay("2099-03-21")] }),
    intercept(path) {
      if (path.endsWith("/inquiries/booking-1"))
        return Promise.resolve(
          json({
            bookingRequest: {
              ...submittedBooking,
              requestedDays: [{ date: "2099-03-21" }],
              status: "under_review",
              updatedAt: time,
            },
          }),
        );
    },
  };
  await renderAdmin({ organizerId: "organizer-1" });
  await click("Prepare quotation");
  const brief = container.querySelector(".quotation-inquiry-brief").textContent;
  const scope = container.querySelector(".quotation-event-scope").textContent;
  assert.match(brief, /Guest count22/);
  assert.doesNotMatch(brief, /2099|Guest count30/);
  assert.match(scope, /Guests30/);
  const day = container.querySelector(".quote-day-toggle");
  assert.match(day.textContent, /Day 1.*Time not provided/);
  assert.doesNotMatch(day.textContent, /Mar 21, 2099/);
  await act(async () => day.click());
  const panel = document.getElementById(day.getAttribute("aria-controls"));

  assert.equal(panel.hidden, false);
  assert.equal(panel.querySelector("time").dateTime, "2099-03-21");
  assert.equal(button("Send").disabled, false);
  assert.equal(writes().length, 0);
});

test("organizer can save a draft while alternatives block send and refresh after Planning resolves them", async () => {
  const blocker = "Resolve alternative dates in Planning before sending.";
  const { booking, organizer } = inquiryQuote([]);
  let draft;
  let releasePreparation;
  const props = {
    inquiry: booking,
    organizer,
    planningRevision: 0,
    planningAvailable: true,
  };
  const firstDay = quotedDay("2099-03-21");
  const secondDay = quotedDay("2099-03-22");

  scenario = {
    package: { id: "package-1", packageType: "catalog", sections: [] },
    scope: quoteScope({ days: [firstDay, secondDay] }),
    scopeRevision: "pending-options",
    blockers: [blocker],
    intercept(path, method) {
      if (path.endsWith("/inquiries/booking-1"))
        return Promise.resolve(json({ bookingRequest: booking }));

      if (path.endsWith("/quotations/draft") && method === "POST") {
        const saved = JSON.parse(writes().at(-1).body);
        draft = { revision: "draft-1", ...saved };

        return Promise.resolve(json({ draft }));
      }

      if (path.endsWith("/quotations/prepare") && !scenario.blockers.length)
        return new Promise((resolve) => {
          releasePreparation = () =>
            resolve(
              json({
                preparation: {
                  scope: scenario.scope,
                  expectedScopeRevision: scenario.scopeRevision,
                  expectedBookingUpdatedAt: time,
                  expectedPackageUpdatedAt: time,
                  packageId: "package-1",
                  currentOffer: null,
                  baseAmountMinor: 100000,
                  items: [],
                  draft,
                  blockers: [],
                },
              }),
            );
        });
    },
  };
  await render(InquiryQuotations, props);
  assert.match(container.textContent, /Resolve alternative dates in Planning/);
  assert.equal(button("Send quote").disabled, true);
  await change("Inclusions, exclusions or assumptions", "Delivery included");
  await click("Save draft");
  assert.equal(draft.terms, "Delivery included");

  scenario.blockers = [];
  scenario.scope = quoteScope({ days: [secondDay] });
  scenario.scopeRevision = "agreed-day";
  await render(InquiryQuotations, { ...props, planningRevision: 1 }, false);
  assert.equal(button("Send quote").disabled, true);
  assert.equal(writes().length, 1);
  await act(async () => releasePreparation());

  const dayToggles = container.querySelectorAll(".quote-day-toggle");

  assert.equal(dayToggles.length, 1);
  assert.equal(dayToggles[0].querySelector("strong").textContent, "Day 1");
  assert.doesNotMatch(dayToggles[0].textContent, /Mar 2[12], 2099/);
  assert.doesNotMatch(
    container.textContent,
    /Resolve alternative dates in Planning/,
  );
  assert.equal(button("Send quote").disabled, false);
  await click("Send quote");
  const sent = JSON.parse(writes().at(-1).body);
  assert.equal(sent.expectedScopeRevision, "agreed-day");
  assert.equal(sent.expectedDraftRevision, "draft-1");
  assert.equal(sent.terms, "Delivery included");
});

test("customer sees revised day assignments and opens the previous issued snapshot", async () => {
  const line = addonItem({ totalHours: 7 });
  const assignment = { serviceId: line.serviceId, name: line.description };
  const first = quotedDay("2099-07-08", {
    venueName: "Garden Hall",
    setup: "Indoor",
    services: [{ ...assignment, hours: 4 }],
  });
  const previous = quotedDay("2099-07-09", {
    venueName: "Bay Pavilion",
    setup: "Banquet",
    services: [{ ...assignment, hours: 3 }],
  });
  const revised = { ...previous, venueName: "Ballroom", setup: "Ceremony" };

  scenario = {
    quote: {
      ...quotation(),
      version: 2,
      items: [line],
      totalAmountMinor: 120000,
      scope: quoteScope({ days: [first, revised] }),
    },
    history: [
      {
        ...quotation("superseded"),
        id: "issued-version-one",
        sentAt: time,
        supersededAt: laterRevision,
        items: [line],
        totalAmountMinor: 120000,
        scope: quoteScope({ days: [first, previous] }),
      },
    ],
  };
  await render(Quotations, { admin: false, bookingId: "booking-1" });
  const current = container.querySelector(".quotation-offer");
  const rows = [...current.querySelectorAll(".quotation-event-day")];
  assert.match(current.textContent, /Version 2/);
  assert.match(
    rows[0].textContent,
    /Garden Hall.*Setup: Indoor.*Extra lighting \(4 h\)/,
  );
  assert.match(
    rows[1].textContent,
    /Ballroom.*Setup: Ceremony.*Extra lighting \(3 h\)/,
  );
  assert.equal(current.querySelectorAll(".quotation-summary-line").length, 2);
  assert.match(
    current.querySelector(".quotation-summary-lines").textContent,
    /Extra lighting7 hours\+₱200\.00/,
  );
  assert.match(
    current.querySelector(".quotation-hero-total").textContent,
    /₱1,200\.00/,
  );
  assert.doesNotMatch(current.textContent, /Bay Pavilion/);
  const history = container.querySelector(".quotation-history-item");
  assert.match(history.textContent, /Version 1 · Superseded/);
  await act(async () => history.click());
  const saved = container.querySelector(
    ".quotation-history .quotation-breakdown",
  );
  assert.match(saved.textContent, /Bay Pavilion.*Setup: Banquet/);
  assert.doesNotMatch(saved.textContent, /Ballroom/);
  assert.equal(writes().length, 0);
});

test("customer history preserves itemized day and whole-booking charges", async () => {
  const first = quotedDay("2099-07-08");
  const second = quotedDay("2099-07-09");
  const service = {
    id: "service-line",
    type: "service",
    catalogItemId: "service-1",
    description: "Lighting",
    eventDayIds: [first.id, second.id],
    direction: "add",
    amountMinor: 20000,
    pricing: {
      fixedPriceMinor: 10000,
      includedHours: 2,
      hourlyRateMinor: 5000,
      totalHours: 4,
      billableHours: 2,
    },
  };
  const discount = {
    id: "discount",
    type: "adjustment",
    catalogItemId: null,
    description: "Discount",
    eventDayIds: [],
    direction: "deduct",
    amountMinor: 1000,
  };
  scenario = {
    quote: {
      ...quotation(),
      baseAmountMinor: 0,
      items: [service, discount],
      totalAmountMinor: 19000,
      scope: quoteScope({ days: [first, second] }),
    },
  };
  await render(Quotations, { admin: false, bookingId: "booking-1" });

  const lines = [
    ...container.querySelectorAll(".quotation-summary-line"),
  ].filter((line) => !line.closest("[hidden]"));

  assert.equal(lines.length, 2);
  assert.match(
    lines[0].textContent,
    /Lighting.*4 hours.*₱100\.00 for 2 hours.*2 extra hours × ₱50\.00\/hour/,
  );
  assert.match(lines[1].textContent, /Discount.*−₱10.00/);
  const dayDetails = container.querySelectorAll(".quote-day-details");
  assert.equal(dayDetails.length, 2);

  for (const details of dayDetails) {
    assert.doesNotMatch(details.textContent, /Lighting|Discount|₱/);
    assert.match(details.textContent, /No separate charges/);
  }

  assert.match(
    container.querySelector(".quotation-hero-total").textContent,
    /₱190\.00/,
  );
  assert.equal(writes().length, 0);
});

test("only selected days are listed on a shared charge and hourly pricing shows the hours once", async () => {
  const days = ["2099-07-08", "2099-07-09", "2099-07-10"].map((date) =>
    quotedDay(date),
  );

  const line = {
    id: "lighting",
    type: "service",
    catalogItemId: "lighting",
    description: "Lighting",
    eventDayIds: [days[0].id, days[2].id],
    direction: "add",
    amountMinor: 20000,
    pricing: {
      fixedPriceMinor: null,
      includedHours: null,
      hourlyRateMinor: 5000,
      totalHours: 4,
      billableHours: 4,
    },
  };
  scenario = {
    quote: {
      ...quotation(),
      baseAmountMinor: 0,
      totalAmountMinor: 25000,
      items: [line, { ...item, eventDayId: days[1].id }],
      scope: quoteScope({ days }),
    },
  };
  await render(Quotations, { admin: false, bookingId: "booking-1" });
  const shared = container.querySelector(".quote-booking");
  assert.match(
    shared.textContent,
    /Lighting4 hours × ₱50.00\/hourDay 1, Day 3/,
  );
  assert.doesNotMatch(shared.textContent, /Day 2|Flowers/);
  const direct = [...container.querySelectorAll(".quote-day-details")];
  assert.equal(direct.length, 3);

  for (const day of direct)
    assert.doesNotMatch(day.textContent, /Lighting|₱200/);

  assert.match(direct[1].textContent, /Flowers.*₱50/);
  assert.equal(writes().length, 0);
});
