import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("My events shows public day arrangements and restores focus after viewing details", async () => {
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
      inquiryDetails: {
        contact: { name: "Demo Customer", phoneNumber: "5551234567" },
        dateFlexible: false,
        datePreference: null,
        guestCount: null,
        venueMode: null,
        venue: null,
        venuePreference: null,
        package: null,
        budget: null,
        notes: null,
      },
      agreedDetails: {},
      resolvedDetails: {},
      requestedDayCount: null,
      durationHours: null,
      requestedDays: null,
      eventDays: [],
      requestedServices: [],
      timeZone: "Asia/Manila",
      submittedAt: "2026-12-11T00:00:00Z",
      updatedAt: "2026-12-11T00:00:00Z",
    };
    const requestedDay = {
      id: "requested-day",
      date: "2027-01-16",
      startsAt: "2027-01-16T12:00:00Z",
      endsAt: "2027-01-16T17:00:00Z",
    };
    const eventDay = {
      ...requestedDay,
      endDate: "2027-01-17",
      status: "requested",
      venueId: null,
      venueName: null,
      venueDetails: null,
      setup: null,
      services: [],
      replacementEventDayId: null,
    };
    const item = {
      ...common,
      salesMilestone: "quote_sent",
      inquiryDetails: {
        ...common.inquiryDetails,
        budget: "68500",
        guestCount: 120,
        venuePreference: "Reception hall",
        notes: "Leave space for a guest book.",
        package: { id: "garden", name: "Garden celebration" },
      },
      agreedDetails: { guestCount: 135 },
      resolvedDetails: { guestCount: 135 },
      requestedDayCount: 1,
      packageId: "current",
      packageName: "Current celebration",
      packagePrice: { amountMinor: 7000000 },
      packageMaxGuests: 100,
      exceedsGuestCapacity: true,
      requestedServices: [
        { serviceId: "florals", name: "Table florals", included: true },
        { serviceId: "lights", name: "String lights", included: false },
        { serviceId: "archived", name: "Photo booth", included: false },
      ],
      requestedDays: [requestedDay],
      eventDays: [eventDay],
    };

    const earlier = {
      ...common,
      id: "earlier",
      eventType: "Reunion",
      inquiryDetails: {
        ...common.inquiryDetails,
        budget: "Negotiable",
        dateFlexible: true,
        datePreference: "Any Saturday",
        venueMode: "need_venue",
      },
      requestedServices: Array.from({ length: 5 }, (_, index) => ({
        serviceId: `extra-${index}`,
        name: `Extra ${index + 1}`,
        included: false,
      })),
    };

    const previewRequests = [];
    const linked = { ...common, id: "linked", eventType: "Birthday" };

    const confirmed = {
      ...common,
      id: "confirmed",
      status: "accepted",
      salesMilestone: "booking_confirmed",
      confirmation: { evidence: "PRIVATE_CONFIRMATION" },
      eventDays: [
        ...["moved", "postponed", "cancelled", "scheduled"].map(
          (status, index) => {
            const date = `2027-01-${18 + index}`;

            return {
              ...eventDay,
              date,
              endDate: date,
              id: status,
              status,
              startsAt: `${date}T02:00:00Z`,
              endsAt: `${date}T06:00:00Z`,
              replacementEventDayId: status === "moved" ? "scheduled" : null,
            };
          },
        ),
      ],
    };

    Object.assign(confirmed.eventDays[3], {
      venueName: "Bay Pavilion",
      venueDetails: "South entrance",
      setup: "Banquet setup",
      checks: [{ note: "PRIVATE_CHECK" }],
      notes: "PRIVATE_DAY_NOTE",
      services: [
        {
          serviceId: null,
          name: "Photography",
          hours: 4,
          notes: "PRIVATE_SERVICE_NOTE",
        },
      ],
    });
    const pages = [];
    const offer = Promise.withResolvers();
    globalThis.fetch = async (input) => {
      const url = new URL(input);

      if (url.pathname.startsWith("/v1/services/extra-")) {
        previewRequests.push(url.pathname);

        return Response.json({ imageUrl: null });
      }

      switch (url.pathname) {
        case "/v1/packages/garden":
        case "/v1/services/lights":
          return Response.json({ name: "Renamed", imageUrl: "/photo.jpg" });
        case "/v1/services/florals":
          return Response.json({ imageUrl: null });
        case "/v1/services/archived":
          return Response.json({ error: "Archived" }, { status: 404 });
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
        case "/v1/booking-requests/confirmed":
          return Response.json({ bookingRequest: confirmed });
        case "/v1/booking-requests/inquiry/package":
          return Response.json({
            package: null,
            bookingUpdatedAt: item.updatedAt,
          });
        case "/v1/booking-requests/earlier/quotations":
        case "/v1/booking-requests/linked/quotations":
        case "/v1/booking-requests/confirmed/quotations":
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
    assert.match(dialog.textContent, /Planned schedule/);
    assert.equal(
      dialog.querySelector(".booking-details-next .button-primary").textContent,
      "View quotation",
    );
    assert.match(
      dialog.querySelector(".booking-details-more").textContent,
      /₱68,500\.00/,
    );
    const rows = popup.querySelectorAll(".booking-details-more summary");
    const tiles = popup.querySelectorAll(".booking-overview-date time");
    assert.equal(tiles.length, 1);
    assert.equal(tiles[0].getAttribute("datetime"), "2027-01-16");
    assert.match(popup.textContent, /Saturday, January 16, 2027/);
    const facts = popup.querySelector(".booking-overview-facts");
    assert.deepEqual(
      [...facts.querySelectorAll("dd")].map((row) => row.textContent),
      ["Reception hall", "120", "₱68,500.00"],
    );
    assert.match(
      popup.querySelector(".booking-agreement").textContent,
      /Guest count135/,
    );
    assert.match(popup.textContent, /Current package · Current celebration/);
    assert.match(
      popup.textContent,
      /exceeds the selected package’s capacity of 100/,
    );
    const catalog = popup.querySelector(".booking-overview-services");
    assert.match(catalog.textContent, /Garden celebration/);
    assert.match(catalog.textContent, /Included servicesTable florals/);
    assert.match(
      catalog.textContent,
      /Requested servicesString lightsPhoto booth/,
    );
    assert.doesNotMatch(catalog.textContent, /Renamed/);
    assert.equal(catalog.querySelectorAll('img[src="/photo.jpg"]').length, 2);
    assert.match(
      popup.querySelector(".booking-overview-note").textContent,
      /guest book/,
    );
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent, /Original request/);
    assert.match(rows[1].textContent, /Request history/);
    assert.ok([...rows].every((row) => row.querySelector("svg")));
    assert.equal(rows[0].parentElement.open, false);
    await act(async () => rows[0].click());
    assert.equal(rows[0].parentElement.open, true);
    assert.match(rows[0].parentElement.textContent, /Contact information/);
    assert.match(rows[0].parentElement.textContent, /Intake answers/);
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
    const flexible = document.querySelector("dialog[open]");
    assert.match(flexible.textContent, /Flexible date/);
    assert.match(flexible.textContent, /Any Saturday/);
    assert.equal(flexible.querySelector(".booking-overview-date time"), null);
    const flexibleFacts = flexible.querySelector(".booking-overview-facts");
    assert.match(flexibleFacts.textContent, /Needs a venue/);
    assert.match(flexibleFacts.textContent, /Negotiable/);
    const more = flexible.querySelector(".booking-overview-services details");
    assert.equal(more.open, false);
    assert.equal(previewRequests.length, 4);
    await act(async () => more.querySelector("summary").click());
    assert.equal(more.open, true);
    assert.match(more.textContent, /Extra 5/);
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
    assert.equal(older.querySelector(".booking-overview-date time"), null);
    assert.equal(older.querySelector(".booking-overview-services"), null);
    assert.equal(older.querySelector(".booking-overview-note"), null);
    assert.equal(
      older.querySelectorAll(".booking-overview-facts dd").length,
      2,
    );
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
    await act(async () =>
      navigateWorkspace(customerBookingRequestPath(confirmed.id)),
    );
    const current = document.querySelector("dialog[open]");
    assert.match(current.textContent, /Booking confirmed/);
    const schedule = current.querySelector('[aria-label="Current schedule"]');
    const days = [...schedule.querySelectorAll("article")];
    assert.deepEqual(
      days.map((day) => day.querySelector(".badge").textContent),
      ["Scheduled", "Moved", "Postponed", "Cancelled"],
    );
    assert.match(days[0].textContent, /Bay Pavilion · South entrance/);
    assert.match(days[0].textContent, /Banquet setup/);
    assert.match(days[0].textContent, /Photography · 4 h/);
    assert.match(days[1].textContent, /Replacement date · Jan 21, 2027/);
    assert.match(days[2].textContent, /Tuesday, January 19, 2027/);
    assert.match(days[3].textContent, /Wednesday, January 20, 2027/);
    assert.doesNotMatch(current.textContent, /PRIVATE_/);
    assert.doesNotMatch(
      current.querySelector(".booking-details-more details").textContent,
      /January (18|19|20|21)|Jan (18|19|20|21)/,
    );
    assert.equal(
      current.querySelector('button[aria-label^="Edit times"]'),
      null,
    );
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
