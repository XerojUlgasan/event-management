import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("My events keeps the list and restores focus after card and linked details", async () => {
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
    const item = {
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
    const earlier = { ...common, id: "earlier", eventType: "Reunion" };
    const linked = { ...common, id: "linked", eventType: "Birthday" };
    const pages = [];
    const offer = Promise.withResolvers();
    globalThis.fetch = async (input) => {
      const url = new URL(input);

      switch (url.pathname) {
        case "/v1/booking-requests/mine": {
          const cursor = url.searchParams.get("cursor");
          pages.push(cursor);

          return Response.json({
            bookingRequests: cursor ? [earlier] : [item],
            nextCursor: cursor ? null : "next",
          });
        }
        case "/v1/booking-requests/linked":
          return Response.json({ bookingRequest: linked });
        case "/v1/booking-requests/inquiry/package":
          return Response.json({
            package: null,
            bookingUpdatedAt: item.updatedAt,
          });
        case "/v1/booking-requests/earlier/quotations":
        case "/v1/booking-requests/linked/quotations":
        case "/v1/booking-requests/inquiry/quotations":
          if (url.pathname.includes("/inquiry/")) await offer.promise;

          return Response.json({
            quotations: [],
            currentOffer: url.pathname.includes("/inquiry/")
              ? {
                  id: "sent-quote",
                  version: 1,
                  items: [],
                  baseAmountMinor: 6850000,
                  totalAmountMinor: 6850000,
                  status: "sent",
                }
              : null,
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
    const {
      customerBookingRequestPath,
      navigateWorkspace,
      useWorkspaceLocation,
    } = await server.ssrLoadModule(
      "/src/lib/navigation/workspace-navigation.ts",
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
    function Events() {
      const { search } = useWorkspaceLocation("/app/events");

      return createElement(BookingList, {
        onOpenChat: (reference) => chats.push(reference),
        requestedId: new URLSearchParams(search).get("bookingRequest"),
      });
    }
    await act(async () =>
      root.render(
        createElement(NotificationProvider, null, createElement(Events)),
      ),
    );
    const opener = document.querySelector('button[aria-label^="View details"]');
    assert.ok(opener);
    opener.focus();
    await act(async () => opener.click());
    const dialog = document.querySelector("dialog[open]");
    assert.ok(dialog);
    assert.ok(dialog.classList.contains("modal-backdrop"));
    const popup = dialog.querySelector(".modal");
    assert.ok(popup);
    const tabs = popup.querySelector('[role="tablist"]');
    assert.ok(tabs);
    assert.match(popup.textContent, /Quote sent/);
    // A delayed quote must not swap the action under a focused chat button.
    assert.match(popup.textContent, /Checking for a quotation/);
    assert.equal(popup.querySelector(".booking-details-next button"), null);
    await act(async () => offer.resolve());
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
    const rows = popup.querySelectorAll(".booking-details-more summary");
    assert.equal(rows.length, 3);
    assert.ok([...rows].every((row) => row.querySelector("svg")));
    await act(async () => rows[1].click());
    assert.equal(rows[1].parentElement.open, true);
    await act(async () =>
      popup.querySelector(".booking-details-next button").click(),
    );
    assert.equal(
      document.activeElement,
      popup.querySelector('[role="tabpanel"]'),
    );
    assert.match(popup.textContent, /Offer total/);

    const previousTab = () =>
      act(async () => {
        const active = tabs.querySelector('[aria-selected="true"]');
        active.focus();
        active.dispatchEvent(
          new browser.KeyboardEvent("keydown", {
            key: "ArrowLeft",
            bubbles: true,
          }),
        );
      });

    await previousTab();
    assert.match(popup.textContent, /Package to be prepared/);
    await previousTab();
    assert.equal(document.activeElement.textContent, "Overview");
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

    const loadMore = document.querySelector(
      ".customer-events-load-more button",
    );
    await act(async () => loadMore.click());
    const earlierButton = document.querySelector(
      'button[aria-label^="View details for Reunion"]',
    );
    assert.ok(earlierButton);
    // Pointer activation can leave focus on a different card.
    opener.focus();
    await act(async () => earlierButton.click());
    const close = 'button[aria-label="Close request details"]';
    await act(async () => document.querySelector(close).click());
    assert.ok(document.activeElement === earlierButton);

    await act(async () =>
      navigateWorkspace(
        customerBookingRequestPath(linked.id) + "&keep=yes#list",
      ),
    );
    const historyLength = window.history.length;
    const older = document.querySelector("dialog[open]");
    assert.ok(older);
    assert.match(older.textContent, /Birthday/);
    assert.match(older.textContent, /Date not provided/);
    assert.match(older.textContent, /No quotation yet/);
    assert.equal(
      older.querySelector(".booking-details-next .button-primary"),
      null,
    );
    const chat = older.querySelector(".booking-details-next .button-secondary");
    await act(async () => chat.click());
    assert.deepEqual(chats, [linked.reference]);
    assert.equal(older.querySelector('button[aria-label^="Edit times"]'), null);
    await act(async () => older.querySelector(close).click());
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.ok(document.activeElement === document.querySelector("h1"));
    assert.equal(
      window.location.search + window.location.hash,
      "?keep=yes#list",
    );
    assert.equal(window.history.length, historyLength);
    assert.deepEqual(pages, [null, "next"]);
    assert.ok(opener.isConnected && earlierButton.isConnected);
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
