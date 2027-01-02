import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const bookingId = "booking-1";
const createdAt = "2026-12-04T04:00:00.000Z";

const webRoot = fileURLToPath(new URL("../../", import.meta.url));

const outdatedQuote = {
  id: "outdated-quote",
  bookingRequestId: bookingId,
  version: 2,
  currency: "PHP",
  totalAmountMinor: 150000,
  status: "outdated",
  previousQuotationId: null,
  createdAt,
  updatedAt: createdAt,
  sentAt: createdAt,
  supersededAt: null,
  expiredAt: createdAt,
  days: [
    {
      id: "outdated-day-section",
      eventDayId: "day-postponed",
      version: 2,
      currency: "PHP",
      status: "outdated",
      previousQuotationId: null,
      revisionReason: null,
      createdAt,
      updatedAt: createdAt,
      sentAt: createdAt,
      supersededAt: null,
      items: [],
      totalAmountMinor: 150000,
      eventDate: "2099-07-08",
      guestCount: null,
      startsAt: null,
      endsAt: null,
      setup: null,
      venue: {
        venueKind: "customer_provided",
        venueName: "Original hotel",
        address: "Original address",
      },
    },
  ],
  downPaymentMinor: 75000,
  expiryDays: 14,
  expiresAt: null,
  customerResponse: null,
  responseMessage: null,
  respondedAt: null,
  withdrawnAt: null,
  canRespond: false,
  canWithdraw: true,
};

let shownQuote = outdatedQuote;

const json = (value) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });

let server;
let cacheDir;
let browser;
let React;
let act;
let createRoot;
let NotificationProvider;
let Quotations;
let root;

const calls = [];

const originalFetch = globalThis.fetch;

before(async () => {
  browser = new Window({ url: "http://localhost/" });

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
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  cacheDir = await mkdtemp(join(tmpdir(), "booking-quotation-expiry-"));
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
  ({ NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  ));
  ({ Quotations } = await server.ssrLoadModule(
    "/src/components/quotations/Quotations.tsx",
  ));
  root = createRoot(document.body);

  globalThis.fetch = async (url) => {
    const request = new URL(String(url));
    const eventDayId = request.searchParams.get("eventDayId");
    calls.push({
      path: request.pathname,
      search: request.search,
    });

    if (request.pathname.endsWith("/quotations"))
      return json({
        bookingRequestId: bookingId,
        quotations: [shownQuote],
        currentOffer: shownQuote.status === "sent" ? shownQuote : null,
        nextCursor: null,
      });

    if (request.pathname.endsWith("/quotations/prepare"))
      return json({
        preparation: {
          bookingRequestId: bookingId,
          eventDayId,
          items: [],
          blockers: [],
          draft: null,
        },
      });

    if (request.pathname.endsWith("/quotations/comparison")) return json(null);

    if (request.pathname.endsWith("/mine/change-requests"))
      return json({ requests: [] });

    throw new Error(`Unexpected quotation request: ${request.pathname}`);
  };
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = originalFetch;
  await server?.close();
  browser?.close();

  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

async function render(props) {
  await act(async () =>
    root.render(
      React.createElement(
        NotificationProvider,
        null,
        React.createElement(Quotations, props),
      ),
    ),
  );
}

async function click(label) {
  const target = [...document.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === label,
  );

  assert.ok(target, `Missing button "${label}"`);
  await act(async () => {
    target.dispatchEvent(new browser.MouseEvent("click", { bubbles: true }));
  });
}

test("outdated quote remains visible and can be replaced", async () => {
  await render({ bookingId, admin: false, showHeading: false });

  assert.ok(!document.querySelector(".quotation-offer-header h2"));
  assert.match(
    document.querySelector(".quotation-offer-header").textContent,
    /Version 2/,
  );
  assert.ok(
    [...document.querySelectorAll('[role="status"]')].some(
      (pill) => pill.textContent === "Outdated",
    ),
  );
  assert.match(
    document.querySelector(
      ".quotation-offer-header + .quotation-outdated-notice",
    ).textContent,
    /The organizer will send a new one/,
  );
  assert.doesNotMatch(document.body.textContent, /Expired/);
  assert.match(document.body.textContent, /Original hotel · Original address/);
  assert.doesNotMatch(document.body.textContent, /Withdraw approval/);
  assert.equal(
    [...document.querySelectorAll("button")].some((button) =>
      button.textContent.includes("Accept quotation"),
    ),
    false,
  );

  calls.length = 0;
  await render({
    bookingId,
    organizerId: "organizer-1",
    admin: true,
    dayDecisions: [{ eventDayId: "day-requested", confirmedAt: createdAt }],
    days: [
      { id: "day-scheduled", date: "2099-07-07", status: "scheduled" },
      { id: "day-requested", date: "2099-07-09", status: "requested" },
      { id: "day-postponed", date: "2099-07-08", status: "postponed" },
    ],
  });
  assert.match(
    document.querySelector(".quotation-offer-header h2").textContent,
    /Quotation/,
  );
  await click("Prepare new version");

  assert.match(document.body.textContent, /Prepare new version/);
  assert.ok(!document.querySelector('[aria-label="Terms"]'));
  const fields = [...document.querySelectorAll(".quotation-send-fields input")];

  assert.ok(fields.some((field) => Number(field.value) === 750));
  const selects = [
    ...document.querySelectorAll(".quotation-send-fields select"),
  ];

  assert.ok(selects.some((field) => field.value === "14"));
  assert.deepEqual(
    calls
      .filter((call) => call.path.endsWith("/quotations/prepare"))
      .map((call) => call.search),
    ["?eventDayId=day-scheduled", "?eventDayId=day-requested"],
  );
  assert.deepEqual(
    calls
      .filter((call) => call.path.endsWith("/quotations/comparison"))
      .map((call) => call.search),
    ["?eventDayId=day-scheduled", "?eventDayId=day-requested"],
  );
});

test("pending checkout defers expiry until provider verification closes", async () => {
  shownQuote = {
    ...outdatedQuote,
    status: "sent",
    expiredAt: null,
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
    customerResponse: "accepted",
    canRespond: false,
    canWithdraw: false,
    payment: {
      required: true,
      autoConfirm: false,
      appliedCreditMinor: 0,
      paidMinor: 0,
      dueMinor: 50_000,
      balanceMinor: 100_000,
      excessMinor: 0,
      unappliedMinor: 0,
      pendingCheckout: true,
      canPay: false,
    },
  };
  await render({ bookingId, admin: false, showHeading: false });

  assert.match(document.body.textContent, /Payment is in progress/);
  assert.doesNotMatch(document.body.textContent, /Expired/);
  assert.doesNotMatch(document.body.textContent, /Withdraw approval/);

  shownQuote = {
    ...shownQuote,
    payment: { ...shownQuote.payment, pendingCheckout: false },
  };
  await act(async () => root.render(null));
  await render({ bookingId, admin: false, showHeading: false });
  assert.match(document.body.textContent, /This quotation has expired/);
  assert.doesNotMatch(document.body.textContent, /Withdraw approval/);
  shownQuote = outdatedQuote;
});

async function checkCheckoutCutoff(t, skewMinutes) {
  const { MIN_CHECKOUT_WINDOW_MS } = await server.ssrLoadModule(
    "@event-management/contracts/quotations",
  );
  const { CustomerEventDetails } = await server.ssrLoadModule(
    "/src/components/messages/CustomerEventDetails.tsx",
  );
  const now = Date.parse(createdAt);
  const deviceNow = now + skewMinutes * 60_000;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: deviceNow });
  t.mock.method(performance, "now", () => Date.now() - deviceNow);
  shownQuote = {
    ...outdatedQuote,
    status: "sent",
    expiredAt: null,
    expiresAt: new Date(now + MIN_CHECKOUT_WINDOW_MS + 1_000).toISOString(),
    evaluatedAt: new Date(now).toISOString(),
    customerResponse: "accepted",
    payment: {
      required: true,
      autoConfirm: false,
      appliedCreditMinor: 0,
      paidMinor: 0,
      dueMinor: 50_000,
      balanceMinor: 100_000,
      excessMinor: 0,
      unappliedMinor: 0,
      pendingCheckout: false,
      canPay: true,
    },
  };

  const renderViews = (conversationFooter) =>
    act(async () =>
      root.render(
        React.createElement(
          NotificationProvider,
          null,
          React.createElement(Quotations, {
            bookingId,
            admin: false,
            conversationFooter,
          }),
          React.createElement(CustomerEventDetails, {
            booking: {
              id: bookingId,
              status: "accepted",
              eventType: "Wedding",
              eventDays: [],
              inquiryDetails: {},
            },
            preparation: { state: { status: "loading" }, onRetry() {} },
            onViewQuotation() {},
            onSaved() {},
          }),
        ),
      ),
    );

  const paymentButtons = () =>
    [...document.querySelectorAll("button")]
      .map((button) => button.textContent.trim())
      .filter((label) =>
        /^(Pay down payment|Continue to payment)$/.test(label),
      );

  const notice = /expires too soon.*Ask the organizer for a new quotation/;

  const verifyClosed = () => {
    assert.deepEqual(paymentButtons(), []);
    assert.match(document.querySelector(".bq").textContent, notice);
    assert.match(
      document.querySelector(".customer-event-next").textContent,
      notice,
    );
    assert.match(
      document.querySelector(".event-actions").textContent,
      /View quotation/,
    );
    assert.match(
      document.querySelector(".bq").textContent,
      /Withdraw approval/,
    );
  };

  await act(async () => root.render(null));
  await renderViews();
  const openButtons = [
    "Pay down payment",
    "Continue to payment",
    "Continue to payment",
  ];
  assert.deepEqual(paymentButtons(), openButtons);
  const requestsBeforeCutoff = calls.length;
  await act(async () => t.mock.timers.tick(1_000));
  assert.deepEqual(paymentButtons(), openButtons);
  await act(async () => t.mock.timers.tick(1));
  verifyClosed();
  assert.equal(calls.length, requestsBeforeCutoff);

  shownQuote = {
    ...shownQuote,
    evaluatedAt: new Date(now + 1_001).toISOString(),
    payment: { ...shownQuote.payment, canPay: false },
  };
  await act(async () => root.render(null));
  await renderViews();
  verifyClosed();

  const quotationFooter = document.createElement("div");
  await renderViews(quotationFooter);
  assert.match(quotationFooter.textContent, notice);
  await act(async () => t.mock.timers.tick(MIN_CHECKOUT_WINDOW_MS));
  assert.equal(quotationFooter.textContent, "");
  assert.match(
    document.querySelector(".bq").textContent,
    /quotation has expired/,
  );
  assert.match(
    document.querySelector(".customer-event-next").textContent,
    /Quotation expired/,
  );
  await act(async () => root.render(null));
  shownQuote = outdatedQuote;
}

test("a fast device clock keeps payment open until the server cutoff", (t) =>
  checkCheckoutCutoff(t, 10));

test("a slow device clock shows the recovery message at the server cutoff", (t) =>
  checkCheckoutCutoff(t, -10));
