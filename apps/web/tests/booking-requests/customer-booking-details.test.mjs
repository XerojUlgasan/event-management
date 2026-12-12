import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("My events shows available actions and opens the editor only for an eligible day", async () => {
  const browser = new Window({ url: "http://localhost/app/events" });
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  const globals = [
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
    "IS_REACT_ACT_ENVIRONMENT",
    "fetch",
  ];
  const savedGlobals = globals.map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]);
  let unmount;
  try {
    for (const name of globals.slice(0, -2))
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    const common = {
      id: "inquiry",
      reference: "EV-TEST",
      organizerId: "organizer",
      organizerName: "Test Events",
      status: "under_review",
      eventType: "Wedding",
      preferredDate: null,
      requestedDays: null,
      requestedServices: [],
      timeZone: "Asia/Manila",
      submittedAt: "2026-12-11T00:00:00Z",
      updatedAt: "2026-12-11T00:00:00Z",
    };
    const requestedDay = {
      date: "2027-01-16",
      startsAt: "2027-01-16T12:00:00Z",
      endsAt: "2027-01-16T17:00:00Z",
      operationalSchedule: null,
    };
    let item = {
      ...common,
      salesMilestone: "quote_sent",
      budget: "68500",
      requestedDays: [
        requestedDay,
        {
          date: "2027-01-18",
          startsAt: null,
          endsAt: null,
          eventDayId: "scheduled",
          operationalSchedule: {
            id: "scheduled",
            day: "2027-01-18",
            startsAt: "2027-01-18T02:00:00Z",
            endsAt: "2027-01-18T06:00:00Z",
            timeZone: "Asia/Manila",
            status: "scheduled",
          },
        },
      ],
    };
    let offerAvailable = true;
    globalThis.fetch = async (input) => {
      switch (new URL(input).pathname) {
        case "/v1/booking-requests/mine":
          return Response.json({ bookingRequests: [item], nextCursor: null });
        case "/v1/booking-requests/inquiry":
          return Response.json({ bookingRequest: item });
        case "/v1/booking-requests/inquiry/quotations":
          return Response.json({
            quotations: [],
            currentOffer: offerAvailable ? { id: "sent-quote" } : null,
            nextCursor: null,
          });
        default:
          assert.fail(`Unexpected request to ${input}`);
      }
    };
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { BookingList } = await server.ssrLoadModule(
      "/src/components/booking-requests/BookingList.tsx",
    );
    const uiPath = fileURLToPath(
      new URL("../../../../packages/ui/src/index.ts", import.meta.url),
    );
    const { NotificationProvider } = await server.ssrLoadModule(
      `/@fs${uiPath}`,
    );
    const root = createRoot(
      document.body.appendChild(document.createElement("div")),
    );
    unmount = () => act(async () => root.unmount());
    const chats = [];
    const render = (props = {}) =>
      act(async () =>
        root.render(
          createElement(
            NotificationProvider,
            null,
            createElement(BookingList, {
              onOpenChat: (reference) => chats.push(reference),
              ...props,
            }),
          ),
        ),
      );

    await render();
    const opener = document.querySelector('button[aria-label^="View details"]');
    assert.ok(opener);
    opener.focus();
    await act(async () => opener.click());
    const dialog = document.querySelector("dialog[open]");
    assert.ok(dialog);
    assert.match(dialog.textContent, /Quote sent/);
    assert.match(dialog.textContent, /8:00 PM to Jan 17, 2027, 1:00 AM/);
    assert.equal(dialog.querySelectorAll(".booking-details-note").length, 1);
    assert.equal(
      dialog.querySelector(".booking-details-next .button-primary").textContent,
      "View quotation",
    );
    assert.match(
      dialog.querySelector(".booking-details-more").textContent,
      /₱68,500\.00/,
    );
    assert.equal(dialog.querySelectorAll('input[type="time"]').length, 0);
    const edits = dialog.querySelectorAll('button[aria-label^="Edit times"]');
    assert.equal(edits.length, 1);
    await act(async () => edits[0].click());
    assert.equal(dialog.querySelector('input[type="checkbox"]').checked, true);
    assert.equal(dialog.querySelectorAll('input[type="time"]').length, 2);
    await act(async () =>
      dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
    );
    assert.equal(document.activeElement, opener);

    item = { ...common, eventType: "Birthday" };
    offerAvailable = false;
    await render({ requestedId: item.id });
    const older = document.querySelector("dialog[open]");
    assert.ok(older);
    assert.match(older.textContent, /Date not provided/);
    assert.match(older.textContent, /No quotation yet/);
    assert.equal(
      older.querySelector(".booking-details-next .button-primary"),
      null,
    );
    const chat = older.querySelector(".booking-details-next .button-secondary");
    await act(async () => chat.click());
    assert.deepEqual(chats, [item.reference]);
    assert.equal(older.querySelector('button[aria-label^="Edit times"]'), null);
  } finally {
    await unmount?.();
    await server.close();
    await browser.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
