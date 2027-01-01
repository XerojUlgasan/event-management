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
    const venueWrites = [];
    let failCatalog = false;
    let failRequests = false;
    let staleWrite = false;
    let currentInquiry = item;
    const serviceWrites = [];
    const scheduled = {
      ...common,
      id: "scheduled",
      eventDays: [
        {
          ...eventDay,
          id: "scheduled-day",
          status: "scheduled",
          services: [
            {
              ...service("one", "Photography", 4),
              serviceLineId: "11111111-1111-4111-8111-111111111111",
            },
            {
              ...service("two", "Flowers", null),
              serviceLineId: "22222222-2222-4222-8222-222222222222",
            },
          ],
        },
      ],
    };
    const offer = Promise.withResolvers();
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);

      if (url.pathname === "/v1/services/photography")
        return Response.json({ imageUrl: null });

      if (url.pathname.startsWith("/v1/services/extra-")) {
        previewRequests.push(url.pathname);

        return Response.json({ imageUrl: null });
      }

      switch (url.pathname) {
        case "/v1/booking-requests/mine/change-requests":
          if (failRequests) return new Response(null, { status: 503 });

          if (url.searchParams.has("requestId"))
            return Response.json({
              requests: [
                {
                  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  bookingId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                  eventDayId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                  customerName: "Customer",
                  eventType: null,
                  date: "2027-01-16",
                  startsAt: null,
                  endsAt: null,
                  timeZone: "Asia/Manila",
                  kind: "service_change",
                  proposedDate: null,
                  status: "approved",
                  declineReason: null,
                  replacementDayId: null,
                  createdAt: "2026-12-11T00:00:00Z",
                  decidedAt: "2026-12-11T00:00:00Z",
                  payload: {
                    changes: [
                      {
                        op: "add",
                        catalogServiceId:
                          "33333333-3333-4333-8333-333333333333",
                        values: { addonQuantities: [] },
                      },
                    ],
                    display: {
                      changes: [
                        {
                          name: "Lights",
                          before: null,
                          after: { addonQuantities: [] },
                        },
                      ],
                    },
                  },
                },
              ],
            });

          return Response.json({ requests: [] });
        case "/v1/organizer-directory":
          if (failCatalog) {
            failCatalog = false;

            return new Response(null, { status: 503 });
          }

          return Response.json({
            organizers: [
              { id: "organizer", slug: "organizer", name: "Test Events" },
            ],
          });
        case "/v1/organizers/organizer/catalog":
          return Response.json({
            organizer: {
              id: "organizer",
              slug: "organizer",
              name: "Test Events",
            },
            items: [
              {
                id: "33333333-3333-4333-8333-333333333333",
                name: "Lights",
                collection: "services",
                serviceAddons: [
                  { id: "item", label: "Lamp", unit: "item", priceMinor: 100 },
                  {
                    id: "hour",
                    label: "Extra hour",
                    unit: "hour",
                    priceMinor: 100,
                  },
                ],
              },
            ],
          });
        case "/v1/booking-requests/scheduled":
          return Response.json({ bookingRequest: scheduled });
        case "/v1/booking-requests/scheduled/days/scheduled-day/change-requests":
          serviceWrites.push(JSON.parse(options.body));

          return Response.json({
            request: {
              id: "new-request",
              eventDayId: "scheduled-day",
              bookingId: "scheduled",
              status: "pending",
              kind: "service_change",
            },
          });
        case "/v1/booking-requests/inquiry/days/requested-day/requested-change":
          venueWrites.push(JSON.parse(options.body));

          if (staleWrite)
            return Response.json({ error: "Stale booking" }, { status: 409 });

          return Response.json({ bookingRequest: currentInquiry });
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
        case "/v1/booking-requests/inquiry":
          return Response.json({ bookingRequest: currentInquiry });
        case "/v1/booking-requests/earlier":
          return Response.json({ bookingRequest: earlier });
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

    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(CustomerEventTimeline, {
            items: [item],
            now: new Date("2026-12-30T16:05:00Z"),
            onDetails: () => {},
            onSaved: () => {},
          }),
        ),
      ),
    );
    const editDay = document.querySelector(
      'button[aria-label^="Edit event day"]',
    );
    assert.ok(editDay);
    failCatalog = true;
    await act(async () => editDay.click());
    const changeVenue = [
      ...document.querySelectorAll('input[name="change-kind"]'),
    ][2];
    await act(async () => changeVenue.click());

    const retryCatalog = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry catalog",
    );

    assert.ok(retryCatalog);
    await act(async () => retryCatalog.click());
    assert.ok(
      ![...document.querySelectorAll("button")].some(
        (button) => button.textContent === "Retry catalog",
      ),
    );

    const arrangement = [...document.querySelectorAll("select")].find(
      (select) => select.value === "catalog",
    );

    await act(async () => {
      arrangement.value = "customer_provided";
      arrangement.dispatchEvent(new browser.Event("change", { bubbles: true }));
    });
    await act(async () => {
      const input = document.querySelector("[data-venue-fields] input");
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(input, "Private venue");
      input.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
    await act(async () => {
      arrangement.value = "help_requested";
      arrangement.dispatchEvent(new browser.Event("change", { bubbles: true }));
    });
    await act(async () => {
      arrangement.value = "customer_provided";
      arrangement.dispatchEvent(new browser.Event("change", { bubbles: true }));
    });
    assert.equal(document.querySelector("[data-venue-fields] input").value, "");

    const name = [...document.querySelectorAll("input")].find(
      (input) =>
        input.id &&
        document.querySelector(`label[for="${input.id}"]`)?.textContent ===
          "Venue name",
    );

    const address = [...document.querySelectorAll("input")].find(
      (input) =>
        input.id &&
        document.querySelector(`label[for="${input.id}"]`)?.textContent ===
          "Venue address",
    );

    assert.ok(name && address);
    await act(async () => {
      document
        .querySelector("form.day-change-form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        );
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.ok(document.activeElement === name);
    assert.match(
      document.querySelector("form.day-change-form").textContent,
      /Enter a valid venue name/,
    );
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set;
      setValue.call(name, "  Hotel  ");
      name.dispatchEvent(new browser.Event("input", { bubbles: true }));
      setValue.call(address, "  Main Street  ");
      address.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
    await act(async () =>
      document
        .querySelector("form.day-change-form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.deepEqual(venueWrites[0], {
      kind: "venue_change",
      expectedUpdatedAt: item.updatedAt,
      payload: {
        venueKind: "customer_provided",
        customerVenue: {
          name: "Hotel",
          address: "Main Street",
          instructions: null,
        },
      },
    });
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(CustomerEventTimeline, {
            items: [scheduled],
            now: new Date("2026-12-30T16:05:00Z"),
            onDetails: () => {},
            onSaved: () => {},
          }),
        ),
      ),
    );
    await act(async () =>
      document.querySelector('button[aria-label^="Request a change"]').click(),
    );
    await act(async () =>
      [...document.querySelectorAll('input[name="change-kind"]')][3].click(),
    );

    const groups = () =>
      [...document.querySelectorAll("fieldset")].filter((field) =>
        field.querySelector("legend")?.textContent.startsWith("Service change"),
      );

    const choose = async (element, value) =>
      act(async () => {
        element.value = value;
        element.dispatchEvent(new browser.Event("change", { bubbles: true }));
      });

    const addChange = () =>
      [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Add another change",
      );

    await choose(
      groups()[0].querySelectorAll("select")[1],
      "33333333-3333-4333-8333-333333333333",
    );
    await act(async () =>
      groups()[0].querySelector('input[type="checkbox"]').click(),
    );
    assert.match(groups()[0].textContent, /Lamp quantity/);
    assert.doesNotMatch(groups()[0].textContent, /Extra hour quantity/);
    await act(async () =>
      groups()[0].querySelector('input[type="checkbox"]').click(),
    );
    await act(async () => addChange().click());
    await choose(groups()[1].querySelectorAll("select")[0], "update");
    await choose(
      groups()[1].querySelectorAll("select")[1],
      "11111111-1111-4111-8111-111111111111",
    );
    await act(async () => {
      const field = groups()[1].querySelector('input[type="number"]');
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(field, "6");
      field.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
    await act(async () => addChange().click());
    await choose(groups()[2].querySelectorAll("select")[0], "remove");
    await choose(
      groups()[2].querySelectorAll("select")[1],
      "22222222-2222-4222-8222-222222222222",
    );
    await act(async () =>
      document
        .querySelector("form.day-change-form")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.deepEqual(serviceWrites[0], {
      kind: "service_change",
      payload: {
        changes: [
          {
            op: "add",
            catalogServiceId: "33333333-3333-4333-8333-333333333333",
            values: {},
          },
          {
            op: "update",
            serviceLineId: "11111111-1111-4111-8111-111111111111",
            values: { requestedHours: 6 },
          },
          {
            op: "remove",
            serviceLineId: "22222222-2222-4222-8222-222222222222",
          },
        ],
      },
    });
    // Two actors: an organizer saves a newer name while the customer edits address.
    const originalDay = {
      ...item.eventDays[0],
      venueKind: "customer_provided",
      venueId: null,
      customerVenue: {
        name: "Original",
        address: "Old address",
        instructions: "Private note",
      },
    };
    currentInquiry = { ...item, eventDays: [originalDay] };
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(CustomerEventTimeline, {
            items: [currentInquiry],
            now: new Date("2026-12-30T16:05:00Z"),
            onDetails() {},
            onSaved() {},
          }),
        ),
      ),
    );
    await act(async () =>
      document.querySelector('button[aria-label^="Edit event day"]').click(),
    );
    await act(async () =>
      document.querySelectorAll('input[name="change-kind"]')[2].click(),
    );

    const setInput = async (index, value) =>
      act(async () => {
        const input = document.querySelectorAll("[data-venue-fields] input")[
          index
        ];
        Object.getOwnPropertyDescriptor(
          browser.HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new browser.Event("input", { bubbles: true }));
      });

    const submitDay = async () =>
      act(async () =>
        document
          .querySelector("form.day-change-form")
          .dispatchEvent(
            new browser.Event("submit", { bubbles: true, cancelable: true }),
          ),
      );

    await setInput(1, "New address");
    currentInquiry = {
      ...currentInquiry,
      updatedAt: "2026-12-12T00:00:00Z",
      eventDays: [
        {
          ...originalDay,
          customerVenue: {
            ...originalDay.customerVenue,
            name: "Organizer name",
          },
        },
      ],
    };
    staleWrite = true;
    await submitDay();
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Refresh saved day")
        .click(),
    );
    assert.equal(
      document.querySelectorAll("[data-venue-fields] input")[0].value,
      "Organizer name",
    );
    assert.equal(
      document.querySelectorAll("[data-venue-fields] input")[1].value,
      "New address",
    );
    assert.equal(
      document.querySelector("[data-venue-fields] textarea").value,
      "Private note",
    );
    staleWrite = false;
    await submitDay();
    assert.equal(
      venueWrites.at(-1).payload.customerVenue.name,
      "Organizer name",
    );
    assert.equal(
      venueWrites.at(-1).expectedUpdatedAt,
      currentInquiry.updatedAt,
    );

    // Concurrent changes to the same field require explicit review before retry.
    currentInquiry = { ...item, eventDays: [originalDay] };
    await act(async () =>
      document.querySelector('button[aria-label^="Edit event day"]').click(),
    );
    await act(async () =>
      document.querySelectorAll('input[name="change-kind"]')[2].click(),
    );
    await setInput(0, "Customer name");
    currentInquiry = {
      ...currentInquiry,
      updatedAt: "2026-12-13T00:00:00Z",
      eventDays: [
        {
          ...originalDay,
          customerVenue: {
            ...originalDay.customerVenue,
            name: "Organizer name",
          },
        },
      ],
    };
    staleWrite = true;
    await submitDay();
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Refresh saved day")
        .click(),
    );
    assert.match(
      document.querySelector("form.day-change-form").textContent,
      /Organizer name/,
    );
    assert.equal(
      document.querySelectorAll("[data-venue-fields] input")[0].value,
      "Customer name",
    );
    const writesBeforeReview = venueWrites.length;
    await submitDay();
    assert.equal(venueWrites.length, writesBeforeReview);
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Refresh saved day")
        .click(),
    );
    await submitDay();
    assert.equal(venueWrites.length, writesBeforeReview);
    await act(async () =>
      document.querySelector("[data-review-conflict]").click(),
    );
    staleWrite = false;
    await submitDay();
    assert.equal(
      venueWrites.at(-1).payload.customerVenue.name,
      "Customer name",
    );

    // Changing arrangement cannot silently discard a concurrent private-venue edit.
    currentInquiry = { ...item, eventDays: [originalDay] };
    await act(async () =>
      document.querySelector('button[aria-label^="Edit event day"]').click(),
    );
    await act(async () =>
      document.querySelectorAll('input[name="change-kind"]')[2].click(),
    );
    await act(async () => {
      const select = [...document.querySelectorAll("select")].find(
        (entry) => entry.value === "customer_provided",
      );

      select.value = "help_requested";
      select.dispatchEvent(new browser.Event("change", { bubbles: true }));
    });
    currentInquiry = {
      ...currentInquiry,
      updatedAt: "2026-12-14T00:00:00Z",
      eventDays: [
        {
          ...originalDay,
          customerVenue: {
            ...originalDay.customerVenue,
            name: "New saved venue",
          },
        },
      ],
    };
    staleWrite = true;
    await submitDay();
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Refresh saved day")
        .click(),
    );
    assert.match(
      document.querySelector("form.day-change-form").textContent,
      /New saved venue/,
    );
    const beforeArrangementReview = venueWrites.length;
    await submitDay();
    assert.equal(venueWrites.length, beforeArrangementReview);
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Back")
        .click(),
    );
    assert.ok(!document.body.textContent.includes("New saved venue"));
    staleWrite = false;

    // A day that becomes ineligible closes the editor and clears private details.
    currentInquiry = { ...item, eventDays: [originalDay] };
    await act(async () =>
      document.querySelector('button[aria-label^="Edit event day"]').click(),
    );
    await act(async () =>
      document.querySelectorAll('input[name="change-kind"]')[2].click(),
    );
    currentInquiry = {
      ...currentInquiry,
      eventDays: [{ ...originalDay, status: "cancelled" }],
    };
    staleWrite = true;
    await submitDay();
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Refresh saved day")
        .click(),
    );
    assert.ok(!document.querySelector("form.day-change-form"));
    assert.ok(!document.body.textContent.includes("Private note"));
    staleWrite = false;

    const { CustomerEventDetails } = await server.ssrLoadModule(
      "/src/components/messages/CustomerEventDetails.tsx",
    );
    failRequests = true;
    const mixed = { ...item, eventDays: [originalDay, scheduled.eventDays[0]] };
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(CustomerEventDetails, {
            booking: mixed,
            preparation: { state: { status: "loading" }, onRetry() {} },
            onViewPackage() {},
            onViewQuotation() {},
            onSaved() {},
          }),
        ),
      ),
    );
    assert.match(document.body.textContent, /Unable to load change requests/);
    assert.ok(
      [...document.querySelectorAll("button")].some(
        (button) => button.textContent === "Edit event day",
      ),
    );
    assert.ok(
      ![...document.querySelectorAll("button")].some(
        (button) => button.textContent === "Request a change",
      ),
    );
    failRequests = false;
    const { ChangeRequestDetails } = await server.ssrLoadModule(
      "/src/components/booking-requests/CustomerEventTimeline.tsx",
    );
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(ChangeRequestDetails, {
            request: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              kind: "service_change",
              status: "approved",
              declineReason: null,
            },
            onClose() {},
          }),
        ),
      ),
    );
    assert.match(document.body.textContent, /Before · None/);
    assert.match(document.body.textContent, /After · No add-ons/);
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
