import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const id = (digit) => `${digit.repeat(8)}-0000-4000-8000-000000000000`;

const bookingRequestId = id("1");

const organizerId = id("2");

const customer = { bookingRequestId };

const organizer = { bookingRequestId, organizerId };

const day = { ...customer, eventDayId: id("4"), date: "2027-02-13" };

const change = { date: "2027-02-13", proposedDate: "2027-02-20" };

const meeting = {
  ...customer,
  kind: "call",
  date: "2027-01-08",
  time: "15:00",
  timeZone: "Asia/Manila",
  location: "https://meet.example.test/abc",
  previous: null,
};

const booking = `/app/events?bookingRequest=${bookingRequestId}`;

const workspace = `/app/organizers/${organizerId}`;

const inquiry = `${workspace}/messages?inquiry=${bookingRequestId}`;

const eventDay = (value, previousDate = null) => ({
  type: "event_day_updated",
  payload: { ...day, change: value, previousDate },
});

const answer = (response) => ({
  type: "quotation_responded",
  payload: { ...organizer, quotationId: id("5"), response },
});

const cases = [
  [
    {
      type: "event_day_declined",
      payload: { ...day, reason: "The crew is unavailable." },
    },
    "Event day declined",
    booking,
  ],
  [
    {
      type: "booking_confirmed",
      payload: {
        ...customer,
        quotationId: id("5"),
        dates: [day.date, "2027-02-20"],
      },
    },
    "Booking confirmed",
    booking,
  ],
  [
    {
      type: "booking_status_updated",
      payload: {
        ...customer,
        status: "declined",
        reason: "The last requested day is unavailable.",
      },
    },
    "Booking request declined",
    booking,
  ],
  [eventDay("confirmed"), "Event day confirmed", booking],
  [eventDay("moved", "2027-02-06"), "Event day moved", booking],
  [eventDay("postponed"), "Event day postponed", booking],
  [eventDay("cancelled"), "Event day cancelled", booking],
  [
    {
      type: "consultation_updated",
      payload: { ...meeting, change: "rescheduled" },
    },
    "Consultation rescheduled",
    booking,
  ],
  [
    {
      type: "day_change_declined",
      payload: {
        ...customer,
        ...change,
        kind: "reschedule",
        reason: "Unavailable",
      },
    },
    "Date change request declined",
    booking,
  ],
  [
    {
      type: "day_change_requested",
      payload: { ...organizer, ...change, kind: "cancel" },
    },
    "Event day cancellation requested",
    `${workspace}/change-requests`,
  ],
  [
    { type: "booking_cancelled_by_customer", payload: organizer },
    "Booking cancelled by customer",
    inquiry,
  ],
  [answer("accepted"), "Quotation accepted", inquiry],
  [answer("changes_requested"), "Quotation changes requested", inquiry],
  [answer("declined"), "Quotation declined", inquiry],
  [answer("withdrawn"), "Quotation acceptance withdrawn", inquiry],
  [
    {
      type: "subscription_reminder",
      payload: {
        organizerId,
        kind: "expired",
        expiresAt: "2027-02-12T20:00:00.000Z",
        graceEndsAt: "2027-02-19T20:00:00.000Z",
      },
    },
    "Your subscription ended",
    `${workspace}/billing`,
  ],
  [
    {
      type: "payment_received",
      payload: { ...organizer, amountMinor: 200000, currency: "PHP" },
    },
    "Payment received",
    inquiry,
  ],
  [
    {
      type: "payment_sent",
      payload: { ...customer, amountMinor: 200000, currency: "PHP" },
    },
    "Payment sent",
    booking,
  ],
  [
    {
      type: "payment_received",
      payload: {
        ...organizer,
        amountMinor: 200000,
        currency: "PHP",
        needsReview: true,
      },
    },
    "Payment needs review",
    inquiry,
  ],
];

test("the bell names each change and opens the page that handles it", async () => {
  const browser = new Window({ url: "http://localhost/app/home" });
  const cache = await mkdtemp(join(tmpdir(), "salikha-bell-"));
  const server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@event-management/ui",
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
      ],
    },
    logLevel: "silent",
  });
  let unmount;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "HTMLDialogElement",
      "Element",
      "Node",
      "Event",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const opened = [];
    browser.location.assign = (href) => opened.push(new URL(href));
    browser.history.pushState = (_state, _title, href) =>
      opened.push(new URL(href, "http://localhost"));

    const notifications = cases.map(([content], index) => ({
      ...content,
      id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      createdAt: "2026-12-26T00:00:00.000Z",
      readAt: index < 3 ? null : "2026-12-26T01:00:00.000Z",
    }));

    const marked = [];
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);

      if (options.method === "POST") {
        const item = notifications.find(({ id }) =>
          url.pathname.endsWith(`/notifications/${id}/read`),
        );

        assert.ok(item);
        marked.push(item.type);
        item.readAt = "2026-12-26T01:00:00.000Z";

        return new Response(null, { status: 204 });
      }

      assert.match(String(input), /\/notifications\?/);

      return Response.json({
        notifications,
        unreadCount: notifications.filter(({ readAt }) => !readAt).length,
        nextCursor: null,
      });
    };

    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { NotificationBell } = await server.ssrLoadModule(
      "/src/components/notifications/NotificationBell.tsx",
    );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());
    await act(async () =>
      root.render(createElement(NotificationBell, { profileId: id("9") })),
    );

    const items = () => [...document.querySelectorAll(".notification-item")];

    for (const [index, [, title, path]] of cases.entries()) {
      await act(async () =>
        document.querySelector(".notification-trigger").click(),
      );
      assert.equal(items().length, cases.length);
      const item = items()[index];
      assert.equal(
        item.querySelector(".notification-title").textContent,
        title,
      );

      if (title === "Payment received" || title === "Payment sent")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /2,000\.00/,
        );

      if (title === "Payment received")
        assert.doesNotMatch(
          item.querySelector(".notification-details").textContent,
          /Venue no longer available/,
        );

      if (title === "Payment needs review")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /2,000\.00 · Venue no longer available/,
        );

      if (title === "Event day moved")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /6.* to .*13/,
        );

      if (title === "Date change request declined")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /Unavailable/,
        );

      if (title === "Event day declined")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /Feb 13, 2027.*The crew is unavailable/,
        );

      if (title === "Booking confirmed")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /Feb 13, 2027.*Feb 20, 2027/,
        );

      if (title === "Booking request declined")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /The last requested day is unavailable/,
        );

      // 20:00 UTC is already the next day in Manila.
      if (title === "Your subscription ended")
        assert.match(
          item.querySelector(".notification-details").textContent,
          /Feb 20, 2027/,
        );

      await act(async () => item.click());
      const target = opened.at(-1);
      assert.equal(opened.length, index + 1, title);
      assert.equal(`${target.pathname}${target.search}`, path, title);
    }

    assert.deepEqual(marked, [
      "event_day_declined",
      "booking_confirmed",
      "booking_status_updated",
    ]);
  } finally {
    await unmount?.();
    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
