import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Panel, useBookingConfirmation;
let payload, confirmationResponse;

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
      { status: 200, headers: { "content-type": "application/json" } },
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
