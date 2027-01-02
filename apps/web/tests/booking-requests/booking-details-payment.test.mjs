import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const bookingId = "inquiry";
const createdAt = "2026-12-11T00:00:00.000Z";

let server;
let cacheDir;
let browser;
let React;
let act;
let createRoot;
let NotificationProvider;
let BookingDetails;
let root;

let quote;
let bookingResponse;
let bookingReads;
let savedBookings;

const json = (value) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });

const originalFetch = globalThis.fetch;

const eventDay = (status) => ({
  id: "day",
  date: "2027-01-16",
  startsAt: null,
  endsAt: null,
  endDate: null,
  status,
  guestCount: null,
  venueId: null,
  venueName: null,
  venueIsSeparate: false,
  packageId: null,
  packageName: null,
  packageMaxGuests: null,
  notes: null,
  setup: null,
  services: [],
  replacementEventDayId: null,
  updatedAt: createdAt,
});

const makeBooking = ({
  status,
  milestone,
  dayStatus,
  updatedAt = createdAt,
}) => ({
  id: bookingId,
  organizerId: "organizer",
  organizerName: "Test Events",
  customerId: "customer",
  status,
  salesMilestone: milestone,
  eventType: "Wedding",
  inquiryDetails: {
    contact: { name: "Demo Customer", phoneNumber: null },
    budget: null,
    notes: null,
  },
  eventDays: [eventDay(dayStatus)],
  timeZone: "Asia/Manila",
  submittedAt: createdAt,
  createdAt,
  updatedAt,
});

const makeQuote = (payment) => ({
  id: "quote-1",
  bookingRequestId: bookingId,
  version: 1,
  status: "sent",
  customerResponse: "accepted",
  respondedAt: createdAt,
  withdrawnAt: null,
  expiresAt: null,
  evaluatedAt: new Date().toISOString(),
  canRespond: false,
  canWithdraw: true,
  downPaymentMinor: payment.dueMinor || 200_000,
  totalAmountMinor: 1_000_000,
  payment,
  days: [],
});

before(async () => {
  browser = new Window({ url: "http://localhost/app/events" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "HTMLFormElement",
    "Element",
    "Node",
    "Event",
    "FormData",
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
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  cacheDir = await mkdtemp(join(tmpdir(), "booking-details-payment-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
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
  ({ BookingDetails } = await server.ssrLoadModule(
    "/src/components/booking-requests/BookingDetails.tsx",
  ));
  root = createRoot(document.body);

  globalThis.fetch = async (input) => {
    const request = new URL(String(input));

    if (request.pathname.endsWith("/mine/change-requests"))
      return json({ requests: [] });

    if (request.pathname.endsWith("/quotations"))
      return json({
        bookingRequestId: bookingId,
        quotations: quote ? [quote] : [],
        currentOffer: quote,
        nextCursor: null,
      });

    if (request.pathname === `/v1/booking-requests/${bookingId}`) {
      bookingReads += 1;

      return json({ bookingRequest: bookingResponse });
    }

    throw new Error(`Unexpected request: ${request.pathname}`);
  };
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = originalFetch;
  await server?.close();
  browser?.close();

  if (cacheDir) {
    const { rm } = await import("node:fs/promises");

    await rm(cacheDir, { recursive: true, force: true });
  }
});

async function render(initial) {
  function Harness() {
    const [booking, setBooking] = React.useState(initial);

    return React.createElement(
      NotificationProvider,
      null,
      React.createElement(BookingDetails, {
        item: booking,
        onClose() {},
        onRestoreFocus() {},
        onSaved: (updated) => {
          savedBookings.push(updated);
          setBooking(updated);
        },
        requestActions: null,
      }),
    );
  }

  await act(async () => root.render(React.createElement(Harness)));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test("overview reloads the booking once after the down payment is covered", async () => {
  const initial = makeBooking({
    status: "under_review",
    milestone: "quote_sent",
    dayStatus: "requested",
  });
  bookingResponse = makeBooking({
    status: "accepted",
    milestone: "booking_confirmed",
    dayStatus: "scheduled",
    updatedAt: "2026-12-12T00:00:00.000Z",
  });
  quote = makeQuote({
    required: true,
    autoConfirm: true,
    appliedCreditMinor: 0,
    paidMinor: 200_000,
    dueMinor: 0,
    balanceMinor: 800_000,
    excessMinor: 0,
    unappliedMinor: 0,
    canPay: false,
  });
  bookingReads = 0;
  savedBookings = [];

  await render(initial);

  assert.equal(bookingReads, 1);
  assert.equal(savedBookings.length, 1);
  const dialog = document.querySelector("dialog[open]");

  assert.ok(dialog);
  assert.doesNotMatch(dialog.textContent, /Quote sent/);
  assert.match(dialog.textContent, /Booking confirmed/);
});

test("overview shows the late-payment warning without reloading the booking", async () => {
  const initial = makeBooking({
    status: "under_review",
    milestone: "quote_sent",
    dayStatus: "requested",
  });
  bookingResponse = initial;
  quote = makeQuote({
    required: true,
    autoConfirm: false,
    appliedCreditMinor: 0,
    paidMinor: 0,
    dueMinor: 200_000,
    balanceMinor: 800_000,
    excessMinor: 0,
    unappliedMinor: 200_000,
    venueUnavailableMinor: 200_000,
    canPay: false,
  });
  bookingReads = 0;
  savedBookings = [];

  await render(initial);

  assert.equal(bookingReads, 0);
  assert.equal(savedBookings.length, 0);
  const dialog = document.querySelector("dialog[open]");

  assert.ok(dialog);
  assert.equal(
    document.querySelectorAll(".quotation-venue-unavailable-alert").length,
    1,
  );
  assert.match(
    dialog.textContent,
    /We received your payment of ₱2,000, but this venue is no longer available at this time\. Your booking is not confirmed\. Contact the organizer to choose another time or venue, or to ask for a refund\. Please don’t pay again\./,
  );
  assert.match(dialog.textContent, /Quote sent/);
});
