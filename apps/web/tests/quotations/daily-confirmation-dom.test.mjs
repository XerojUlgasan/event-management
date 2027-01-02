import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server,
  window,
  React,
  act,
  createRoot,
  Panel,
  useBookingConfirmation,
  VenueConflictAlert;
let payload,
  confirmationResponse,
  confirmationStatus = 200;

const requests = [];

const originalFetch = globalThis.fetch;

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
  ]) {
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), ...options });

    return new Response(
      JSON.stringify(
        options.method === "POST" ? confirmationResponse : payload,
      ),
      {
        status: options.method === "POST" ? confirmationStatus : 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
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
  ({ default: Panel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  ));
  ({ useBookingConfirmation } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/use-booking-confirmation.ts",
  ));
  ({ VenueConflictAlert } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/VenueConflictAlert.tsx",
  ));
});

const quote = {
  id: "quote-2",
  bookingRequestId: "inquiry-1",
  version: 2,
  status: "sent",
  customerResponse: "accepted",
  respondedAt: "2026-12-23T00:00:00Z",
  totalAmountMinor: 240000,
  downPaymentMinor: 40000,
  days: [
    {
      id: "first-line",
      eventDayId: "day-1",
      eventDate: "2099-07-08",
      totalAmountMinor: 120000,
    },
    {
      id: "second-line",
      eventDayId: "day-2",
      eventDate: "2099-07-09",
      totalAmountMinor: 120000,
    },
  ],
};

async function render(props = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Screen() {
    const confirmation = useBookingConfirmation({
      organizerId: "organizer",
      inquiryId: "inquiry-1",
      enabled: true,
      refreshVersion: 0,
      onConfirmed() {},
    });

    return React.createElement(Panel, {
      confirmation,
      customerName: "Ana",
      preparationHref: "/preparation",
      onOpenPlanning() {},
      onOpenQuotes() {},
      ...props,
    });
  }
  await act(async () => root.render(React.createElement(Screen)));

  return {
    host,
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("confirmation submits the accepted quotation once for the whole booking", async () => {
  requests.length = 0;
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: quote,
    confirmed: null,
    canConfirm: true,
    blockers: [],
    readOnly: false,
  };
  confirmationResponse = {
    ...payload,
    readOnly: true,
    canConfirm: false,
    confirmed: {
      quotation: quote,
      confirmedAt: "2026-12-24T00:00:00Z",
      tasks: [{ action: "Check venue access", dueOn: null }],
    },
  };
  const { host, cleanup } = await render();

  try {
    assert.match(
      host.textContent,
      /Ready to confirm.*Ana accepted version 2.*both days/,
    );
    assert.equal(
      host.querySelectorAll(".booking-confirmation-days li").length,
      2,
    );
    assert.ok(!host.querySelector("select"));

    const submit = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Confirm booking",
    );

    assert.ok(submit);
    await act(async () => {
      submit.click();
      submit.click();
    });

    const posts = requests.filter(({ method }) => method === "POST");

    assert.equal(posts.length, 1);
    assert.deepEqual(JSON.parse(posts[0].body), { quotationId: "quote-2" });
    assert.equal(new URL(requests[0].url).search, "");
    assert.match(
      host.textContent,
      /Booking confirmed.*Check venue access.*Open preparation/,
    );
  } finally {
    await cleanup();
  }
});

test("a venue refusal shows the full venue message and keeps confirm available", async () => {
  requests.length = 0;
  confirmationStatus = 409;
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: quote,
    confirmed: null,
    canConfirm: true,
    blockers: [],
    readOnly: false,
  };
  confirmationResponse = {
    error:
      "This venue is full at the requested time. Choose another time, date or venue.",
    venueConflict: {
      venueId: "10000000-0000-4000-8000-000000000001",
      eventDayId: "10000000-0000-4000-8000-000000000002",
      startsAt: "2027-03-12T23:00:00.000Z",
      endsAt: "2027-03-13T10:00:00.000Z",
      taken: 1,
      requested: 1,
      limit: 1,
    },
  };
  const { host, cleanup } = await render();

  const confirm = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Confirm booking",
    );

  try {
    await act(async () => confirm().click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

    const alert = host.querySelector(".venue-conflict-alert");

    assert.ok(alert);
    assert.equal(alert.getAttribute("role"), "alert");
    assert.match(alert.textContent, /This venue is full at this time\./);
    assert.match(
      alert.textContent,
      /March 13, 7:00 AM – 6:00 PM · 1 of 1 taken/,
    );
    assert.match(
      alert.textContent,
      /Includes setup and cleanup time\. Choose another time, date or venue\./,
    );
    assert.match(host.textContent, /Venue full/);
    assert.doesNotMatch(host.textContent, /Ready to confirm/);
    assert.match(host.textContent, /Customer accepted/);
    assert.ok(
      ![...host.querySelectorAll("button")].some(
        (button) => button.textContent === "Retry",
      ),
    );
    assert.ok(confirm());

    const posted = requests.findIndex(({ method }) => method === "POST");

    assert.ok(
      requests.slice(posted + 1).some(({ method }) => method === "GET"),
      "confirmation reloads after the refusal",
    );
    assert.ok(host.querySelector(".venue-conflict-alert"));

    confirmationStatus = 200;
    confirmationResponse = {
      ...payload,
      readOnly: true,
      canConfirm: false,
      confirmed: {
        quotation: quote,
        confirmedAt: "2026-12-24T00:00:00Z",
        tasks: [],
      },
    };
    await act(async () => confirm().click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(host.querySelector(".venue-conflict-alert"), null);
    assert.match(host.textContent, /Booking confirmed/);
  } finally {
    confirmationStatus = 200;
    await cleanup();
  }
});

test("other confirmation errors keep Retry", async () => {
  requests.length = 0;
  confirmationStatus = 503;
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: quote,
    confirmed: null,
    canConfirm: true,
    blockers: [],
    readOnly: false,
  };
  confirmationResponse = { error: "The confirmation service is unavailable." };
  const { host, cleanup } = await render();

  try {
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Confirm booking")
        .click(),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.match(host.textContent, /Ready to confirm/);
    assert.equal(host.querySelector(".venue-conflict-alert"), null);
    assert.match(
      host.querySelector('[role="alert"]').textContent,
      /The confirmation service is unavailable\./,
    );
    assert.ok(
      [...host.querySelectorAll("button")].some(
        (button) => button.textContent === "Retry",
      ),
    );
  } finally {
    confirmationStatus = 200;
    await cleanup();
  }
});

test("a malformed venue conflict falls back to a plain error", async () => {
  requests.length = 0;
  confirmationStatus = 409;
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: quote,
    confirmed: null,
    canConfirm: true,
    blockers: [],
    readOnly: false,
  };
  confirmationResponse = {
    error:
      "This venue is full at the requested time. Choose another time, date or venue.",
    venueConflict: { venueId: "not-a-venue" },
  };
  const { host, cleanup } = await render();

  try {
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Confirm booking")
        .click(),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(host.querySelector(".venue-conflict-alert"), null);
    assert.match(host.textContent, /Ready to confirm/);
    assert.match(
      host.querySelector('[role="alert"]').textContent,
      /This venue is full at the requested time\./,
    );

    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Retry")
        .click(),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(host.querySelector('[role="alert"]'), null);
  } finally {
    confirmationStatus = 200;
    await cleanup();
  }
});

test("the venue alert names both dates across midnight and the needed slots", async () => {
  const host = document.createElement("div");

  document.body.append(host);
  const root = createRoot(host);

  try {
    await act(async () =>
      root.render(
        React.createElement(VenueConflictAlert, {
          conflict: {
            venueId: "10000000-0000-4000-8000-000000000001",
            eventDayId: "10000000-0000-4000-8000-000000000002",
            startsAt: "2027-03-13T15:30:00.000Z",
            endsAt: "2027-03-13T17:00:00.000Z",
            taken: 2,
            requested: 2,
            limit: 3,
          },
          timeZone: "Asia/Manila",
        }),
      ),
    );
    assert.match(
      host.textContent,
      /March 13, 11:30 PM – March 14, 1:00 AM · 2 of 3 taken · this booking needs 2 more/,
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("booking blockers link to the exact planning day or Quotes", async () => {
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: null,
    confirmed: {
      quotation: quote,
      confirmedAt: "2026-12-24T00:00:00Z",
      tasks: [],
    },
    canConfirm: false,
    readOnly: false,
    blockers: [
      { kind: "planning", eventDayId: "day-2", message: "Confirm Jan 10." },
      {
        kind: "quote",
        eventDayId: null,
        message: "Send the booking quotation.",
      },
    ],
  };
  const links = [];

  const { host, cleanup } = await render({
    onOpenPlanning: (id) => links.push(id),
    onOpenQuotes: () => links.push("quotes"),
  });

  try {
    assert.match(host.textContent, /Not ready to confirm/);
    assert.match(host.textContent, /Send the booking quotation\./);
    assert.ok(!host.querySelector(".booking-side-summary"));
    assert.ok(!host.textContent.includes("Confirm booking"));
    assert.equal(
      host.querySelectorAll(
        ".booking-confirmation-blockers.quotation-day-list > li > .button-secondary.button-size-small",
      ).length,
      2,
    );
    await act(async () => {
      for (const button of host.querySelectorAll("button")) button.click();
    });
    assert.deepEqual(links, ["day-2", "quotes"]);
  } finally {
    await cleanup();
  }
});

test("a late payment asks for venue review instead of waiting for payment", async () => {
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: {
      ...quote,
      payment: {
        required: true,
        autoConfirm: true,
        appliedCreditMinor: 0,
        paidMinor: 0,
        dueMinor: 40_000,
        balanceMinor: 200_000,
        excessMinor: 0,
        unappliedMinor: 40_000,
        venueUnavailableMinor: 40_000,
        canPay: false,
      },
    },
    confirmed: null,
    canConfirm: false,
    readOnly: false,
    blockers: [
      {
        kind: "payment",
        eventDayId: null,
        message:
          "The customer payment needs venue review before this booking can be confirmed.",
      },
    ],
  };
  const { host, cleanup } = await render();

  try {
    assert.equal(
      host.querySelector(".booking-confirmation-heading h2").textContent,
      "Payment needs review",
    );
    const alert = host.querySelector(".quotation-venue-unavailable-alert");

    assert.ok(alert);
    assert.equal(alert.getAttribute("role"), "alert");
    assert.equal(
      alert.textContent,
      "The customer paid ₱400 after this venue time was taken, so the booking is not confirmed. Send an updated quotation with another time or venue and apply this payment, or arrange a refund.",
    );
    assert.match(host.textContent, /Payment needing venue review/);
    assert.match(
      host.textContent,
      /The customer payment needs venue review before this booking can be confirmed\./,
    );
    assert.doesNotMatch(
      host.textContent,
      /Awaiting down payment|Down payment still due|confirms automatically|Wait for the customer to pay/,
    );
    assert.ok(
      [...host.querySelectorAll("button")].some(
        (button) => button.textContent === "Open Quotes",
      ),
    );

    const confirm = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Confirm booking",
    );

    assert.ok(confirm);
    assert.equal(confirm.disabled, true);
  } finally {
    await cleanup();
  }
});

after(async () => {
  globalThis.fetch = originalFetch;
  await server.close();
  window.close();
});

test("subscription: a booking cannot be confirmed while blocked", async () => {
  const access = await subscriptionHarness(server, {
    createElement: React.createElement,
    act,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Screen() {
    const confirmation = useBookingConfirmation({
      organizerId: "organizer",
      inquiryId: "inquiry-1",
      enabled: true,
      refreshVersion: 0,
      onConfirmed() {},
    });

    return React.createElement(Panel, {
      confirmation,
      customerName: "Ana",
      preparationHref: "/preparation",
      onOpenPlanning() {},
      onOpenQuotes() {},
    });
  }
  requests.length = 0;
  payload = {
    bookingRequestId: "inquiry-1",
    timeZone: "Asia/Manila",
    currentQuotation: quote,
    confirmed: null,
    canConfirm: true,
    blockers: [],
    readOnly: false,
  };
  await act(async () => root.render(access.wrap(React.createElement(Screen))));

  const confirm = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Confirm booking",
    );

  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  assert.equal(access.off(confirm()), false);
  await access.set("expired");
  access.blocked(confirm());
  await access.noWrite(confirm());
  await act(async () => root.unmount());
  host.remove();
});
