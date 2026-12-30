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

    const service = (
      serviceId,
      name,
      requestedHours,
      included = false,
      notes = null,
    ) => ({
      serviceId,
      name,
      requestedHours,
      notes,
      included,
    });

    const eventDay = {
      id: "requested-day",
      date: "2027-01-16",
      startsAt: "2027-01-16T12:00:00Z",
      endsAt: "2027-01-16T17:00:00Z",
      endDate: "2027-01-17",
      status: "requested",
      guestCount: null,
      venueId: null,
      venueName: null,
      packageId: null,
      packageName: null,
      packageMaxGuests: null,
      notes: null,
      setup: null,
      services: [],
      replacementEventDayId: null,
      updatedAt: "2026-12-11T00:00:00Z",
    };
    const common = {
      id: "inquiry",
      organizerId: "organizer",
      organizerName: "Test Events",
      customerId: "customer",
      status: "under_review",
      salesMilestone: null,
      eventType: "Wedding",
      inquiryDetails: {
        contact: { name: "Demo Customer", phoneNumber: "5551234567" },
        budget: null,
        notes: null,
      },
      eventDays: [eventDay],
      timeZone: "Asia/Manila",
      submittedAt: "2026-12-11T00:00:00Z",
      createdAt: "2026-12-11T00:00:00Z",
      updatedAt: "2026-12-11T00:00:00Z",
    };
    const item = {
      ...common,
      salesMilestone: "quote_sent",
      inquiryDetails: {
        ...common.inquiryDetails,
        budget: "68500",
        notes: "Leave space for a guest book.",
      },
      eventDays: [
        {
          ...eventDay,
          guestCount: 65,
          venueId: "hall",
          venueIsSeparate: true,
          venueName: "Reception hall",
          packageId: "garden",
          packageName: "Garden celebration",
          packageMaxGuests: 50,
          packageAddons: [
            {
              id: "extra-hour",
              label: "Extra hour",
              unit: "hour",
              priceMinor: 300_000,
              quantity: 2,
            },
          ],
          venueIncludedMinutes: 300,
          venueExcessMinutes: 120,
          venueMaxGuests: 75,
          packageVenueMaxGuests: 40,
          services: [
            service("florals", "Table florals", null, true),
            service("lights", "String lights", null),
            service("archived", "Photo booth", null),
          ],
        },
      ],
    };

    const earlier = {
      ...common,
      id: "earlier",
      eventType: "Reunion",
      inquiryDetails: { ...common.inquiryDetails, budget: "Negotiable" },
      eventDays: [
        {
          ...eventDay,
          id: "reunion-day",
          guestCount: 65,
          packageId: "garden",
          packageName: "Garden celebration",
          packageMaxGuests: 50,
          venueId: "garden-hall",
          venueName: "Garden hall",
          venueIsSeparate: false,
          venueMaxGuests: 60,
          packageVenueId: "garden-hall",
          packageVenueMaxGuests: 60,
          packageVenueName: "Garden hall",
          date: "2027-02-01",
          startsAt: null,
          endsAt: null,
          endDate: null,
          services: Array.from({ length: 5 }, (_, index) =>
            service(`extra-${index}`, `Extra ${index + 1}`, 2),
          ),
        },
      ],
    };

    const previewRequests = [];
    const linked = {
      ...common,
      id: "linked",
      eventType: "Birthday",
      status: "needs_details",
      eventDays: [
        {
          ...eventDay,
          id: "birthday-day",
          endsAt: null,
          endDate: null,
        },
      ],
    };

    const confirmed = {
      ...common,
      id: "confirmed",
      status: "accepted",
      salesMilestone: "booking_confirmed",
      confirmation: { evidence: "PRIVATE_CONFIRMATION" },
      eventDays: ["moved", "postponed", "cancelled", "scheduled"].map(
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
    };

    Object.assign(confirmed.eventDays[3], {
      venueName: "Bay Pavilion",
      setup: "Banquet setup",
      checks: [{ note: "PRIVATE_CHECK" }],
      notes: "PRIVATE_DAY_NOTE",
      services: [
        service("photography", "Photography", 4, false, "PRIVATE_SERVICE_NOTE"),
      ],
    });
    confirmed.eventDays.push({
      ...eventDay,
      id: "declined-day",
      date: "2027-01-22",
      startsAt: null,
      endsAt: null,
      status: "declined",
      declineReason: "The venue is already booked that Friday.",
    });

    const pages = [];
    const offer = Promise.withResolvers();
    globalThis.fetch = async (input) => {
      const url = new URL(input);

      if (url.pathname === "/v1/services/photography")
        return Response.json({ imageUrl: null });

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
        case "/v1/booking-requests/mine/change-requests":
          return Response.json({ requests: [] });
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
            bookingRequestId: url.pathname.split("/")[3],
            quotations: [],
            currentOffer: url.pathname.includes("/inquiry/")
              ? {
                  id: "sent-quote",
                  bookingRequestId: "inquiry",
                  days: [
                    {
                      id: "day",
                      eventDate: eventDay.date,
                      totalAmountMinor: 6850000,
                      items: [],
                    },
                  ],
                  downPaymentMinor: null,
                  version: 1,
                  items: [],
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
    assert.ok(!popup.querySelector(".booking-details-next button"));
    await act(async () => offer.resolve());
    assert.match(dialog.textContent, /8:00 PM to Jan 17, 2027, 1:00 AM/);
    assert.match(dialog.textContent, /Planned schedule/);
    assert.equal(
      dialog.querySelector(".booking-details-next .button-primary").textContent,
      "View quotation",
    );
    assert.match(dialog.textContent, /₱68,500\.00/);
    const rows = popup.querySelectorAll(".booking-details-more summary");
    assert.match(popup.textContent, /Saturday, January 16, 2027/);
    const facts = popup.querySelector(".booking-overview-facts");
    assert.deepEqual(
      [...facts.querySelectorAll("dd")].map((row) => row.textContent),
      [
        "Reception hall · 5 hr included + 2 hr overtime",
        "65 (50 included + 15 additional)",
      ],
    );
    assert.doesNotMatch(popup.textContent, /exceeds.*capacity/);
    const catalog = popup.querySelector(".booking-overview-services");
    assert.match(catalog.textContent, /Garden celebrationExtra hour × 2/);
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
    assert.equal(rows.length, 1);
    assert.match(rows[0].textContent, /Request details/);
    assert.doesNotMatch(popup.textContent, /Request history/);
    assert.ok([...rows].every((row) => row.querySelector("svg")));
    assert.equal(rows[0].parentElement.open, false);
    await act(async () => rows[0].click());
    assert.equal(rows[0].parentElement.open, true);
    assert.match(rows[0].parentElement.textContent, /Contact information/);
    assert.match(rows[0].parentElement.textContent, /Intake answers/);
    await act(async () =>
      popup.querySelector(".booking-details-next button").click(),
    );
    assert.ok(
      document.activeElement === popup.querySelector('[role="tabpanel"]'),
    );
    assert.match(popup.textContent, /Booking total/);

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
    assert.match(popup.textContent, /No package selected for this day/);
    await previousTab();
    assert.equal(document.activeElement.textContent, "Overview");
    assert.equal(dialog.querySelectorAll('input[type="time"]').length, 0);
    const edits = dialog.querySelectorAll('button[aria-label^="Edit times"]');
    assert.equal(edits.length, 1);
    await act(async () => edits[0].click());
    const endDate = dialog.querySelector('input[type="date"]');
    assert.ok(endDate);
    assert.equal(endDate.min, eventDay.date);
    assert.equal(endDate.value, eventDay.endDate);
    assert.equal(dialog.querySelectorAll('input[type="time"]').length, 2);
    await act(async () =>
      dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
    );
    assert.ok(document.activeElement === opener);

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
    const reunion = document.querySelector("dialog[open]");
    assert.match(reunion.textContent, /February 1, 2027/);
    assert.match(reunion.textContent, /Garden hall · included in package/);
    assert.match(reunion.textContent, /Negotiable/);
    assert.match(reunion.textContent, /exceeds the venue’s capacity of 60/);
    const more = reunion.querySelector(".booking-overview-services details");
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
    assert.match(older.textContent, /January 16, 2027/);
    assert.match(older.textContent, /8:00 PM · End time to be arranged/);
    assert.match(older.textContent, /No quotation yet/);
    assert.equal(
      older
        .querySelector(".booking-overview-date time")
        ?.getAttribute("datetime"),
      linked.eventDays[0].date,
    );
    assert.ok(!older.querySelector(".booking-overview-services"));
    assert.ok(!older.querySelector(".booking-overview-note"));
    assert.equal(
      older.querySelectorAll(".booking-overview-facts dd").length,
      2,
    );
    assert.ok(!older.querySelector(".booking-details-next .button-primary"));
    const chat = older.querySelector(".booking-details-next .button-secondary");
    await act(async () => chat.click());
    assert.deepEqual(chats, [linked.id]);
    assert.ok(older.querySelector('button[aria-label^="Edit times"]'));
    await act(async () => older.querySelector(close).click());
    assert.ok(!document.querySelector("dialog[open]"));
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
    assert.match(current.textContent, /Some days scheduled/);
    const schedule = current.querySelector('[aria-label="Current schedule"]');
    const days = [...schedule.querySelectorAll("article")];
    assert.deepEqual(
      days.map((day) => day.querySelector(".badge").textContent),
      ["Scheduled", "Moved", "Postponed", "Cancelled", "Declined"],
    );
    assert.match(days[0].textContent, /Bay Pavilion/);
    assert.match(days[0].textContent, /Banquet setup/);
    assert.match(days[0].textContent, /Photography · 4 h/);
    assert.match(days[1].textContent, /Replacement date · Jan 21, 2027/);
    assert.match(days[2].textContent, /Tuesday, January 19, 2027/);
    assert.match(days[3].textContent, /Wednesday, January 20, 2027/);
    assert.match(
      days[4].textContent,
      /The venue is already booked that Friday/,
    );
    assert.doesNotMatch(current.textContent, /PRIVATE_/);
    assert.doesNotMatch(
      current.querySelector(".booking-details-more details").textContent,
      /January (18|19|20|21)|Jan (18|19|20|21)/,
    );
    assert.ok(!current.querySelector('button[aria-label^="Edit times"]'));

    // In Manila it is already December 31. Keep one card across the year boundary.
    const { CustomerEventTimeline } = await server.ssrLoadModule(
      "/src/components/booking-requests/CustomerEventTimeline.tsx",
    );
    const newYearBooking = {
      ...common,
      eventDays: [
        {
          ...eventDay,
          id: "next",
          date: "2027-01-01",
          startsAt: null,
          endsAt: null,
        },
        {
          ...eventDay,
          id: "today",
          date: "2026-12-31",
          status: "scheduled",
          startsAt: null,
          endsAt: null,
        },
        {
          ...eventDay,
          id: "cancelled",
          date: "2026-12-30",
          status: "cancelled",
        },
      ],
    };

    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(CustomerEventTimeline, {
            items: [newYearBooking],
            now: new Date("2026-12-30T16:05:00Z"),
            onDetails: () => {},
            onSaved: () => {},
          }),
        ),
      ),
    );
    const card = document.querySelector(".customer-itinerary");
    assert.equal(
      card.querySelector(".customer-event-year").textContent,
      "2026",
    );
    assert.match(card.textContent, /1 of 2 days confirmed/);
    assert.equal(card.querySelectorAll(".customer-day").length, 2);
    assert.equal(
      card.querySelector(".customer-day[data-today=true] time").dateTime,
      "2026-12-31",
    );
    assert.match(
      card.querySelector(".customer-day:last-child .customer-date-stamp")
        .textContent,
      /2027Jan1/,
    );
    assert.equal(
      card.querySelector(".customer-time-full").textContent,
      "Time to be arranged",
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
