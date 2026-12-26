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

const conversationId = id("3");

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
      type: "human_review_requested",
      payload: { conversationId, organizerId },
    },
    "Human review requested",
    `${workspace}/messages?conversation=${conversationId}`,
  ],
  // Saved before the payload named its organizer.
  [
    { type: "human_review_requested", payload: { conversationId } },
    "Human review requested",
    `/app/messages?conversation=${conversationId}`,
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
      id: id((index + 1).toString(16)),
      createdAt: "2026-12-26T00:00:00.000Z",
      readAt: "2026-12-26T01:00:00.000Z",
    }));

    globalThis.fetch = async (input) => {
      assert.match(String(input), /\/notifications\?/);

      return Response.json({ notifications, unreadCount: 0, nextCursor: null });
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

      await act(async () => item.click());
      const target = opened.at(-1);
      assert.equal(opened.length, index + 1, title);
      assert.equal(`${target.pathname}${target.search}`, path, title);
    }
  } finally {
    await unmount?.();
    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
