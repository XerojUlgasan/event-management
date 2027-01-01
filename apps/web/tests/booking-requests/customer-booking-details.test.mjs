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
        service(
          "33333333-3333-4333-8333-333333333333",
          "Photography",
          4,
          false,
          "PRIVATE_SERVICE_NOTE",
        ),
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

      if (url.pathname === "/v1/services/33333333-3333-4333-8333-333333333333")
        return Response.json({ imageUrl: null });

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
        case "/v1/booking-requests/inquiry/planning-catalog":
          if (failCatalog) {
            failCatalog = false;

            return new Response(null, { status: 503 });
          }

          return Response.json({
            organizer: {
              id: "organizer",
              slug: "organizer",
              name: "Test Events",
            },
            items: [],
          });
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
    const { act, createElement, useState } = await import("react");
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
    assert.equal(
      popup.querySelector(".booking-details-next button").textContent,
      "Open chat",
    );
    await act(async () => offer.resolve());
    assert.match(dialog.textContent, /8:00 PM.*1:00 AM/);
    assert.match(dialog.textContent, /Ends Jan 17/);
    assert.equal(dialog.querySelectorAll(".planning-day-choice").length, 1);
    assert.match(dialog.textContent, /65 guests/);
    assert.match(dialog.textContent, /Garden celebration/);
    assert.match(dialog.textContent, /Reception hall/);
    assert.match(dialog.textContent, /Table florals/);
    assert.match(dialog.textContent, /String lights/);
    assert.match(dialog.textContent, /Photo booth/);
    assert.doesNotMatch(dialog.textContent, /Renamed/);
    const rows = popup.querySelectorAll(".booking-details-more summary");
    assert.equal(rows.length, 1);
    assert.match(rows[0].textContent, /Request details/);
    assert.equal(rows[0].parentElement.open, false);
    await act(async () => rows[0].click());
    assert.equal(rows[0].parentElement.open, true);
    assert.match(rows[0].parentElement.textContent, /Contact information/);
    assert.match(rows[0].parentElement.textContent, /Intake answers/);
    assert.match(rows[0].parentElement.textContent, /guest book/);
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
    assert.match(reunion.textContent, /Garden hallIncluded in package/);
    assert.match(reunion.textContent, /Negotiable/);
    assert.match(reunion.textContent, /exceeds the venue’s capacity of 60/);
    assert.match(reunion.textContent, /Extra 5/);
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
    assert.match(older.textContent, /8:00 PM/);
    assert.match(older.textContent, /No quotation yet/);
    assert.equal(
      older.querySelector(".planning-day-choice time").dateTime,
      linked.eventDays[0].date,
    );
    assert.ok(!older.querySelector(".booking-details-next .button-primary"));
    const chat = older.querySelector(".booking-details-next .button-secondary");
    await act(async () => chat.click());
    assert.deepEqual(chats, [linked.id]);
    assert.ok(
      [...older.querySelectorAll("button")].some(
        (button) => button.getAttribute("aria-label") === "Edit",
      ),
    );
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
    assert.match(current.textContent, /Event days/);
    assert.ok(current.querySelectorAll(".planning-day-choice").length >= 5);
    assert.doesNotMatch(current.textContent, /PRIVATE_/);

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

    const { CustomerDayPlanning } = await server.ssrLoadModule(
      "/src/components/booking-requests/CustomerDayPlanning.tsx",
    );
    const originalDay = {
      ...eventDay,
      venueKind: "none",
      venueExcessMinutes: 0,
      packageAddons: [],
      guestCount: 25,
      notes: "PRIVATE_DAY_NOTE",
      services: [
        service(
          "33333333-3333-4333-8333-333333333333",
          "Photography",
          4,
          false,
          "PRIVATE_SERVICE_NOTE",
        ),
      ],
    };
    currentInquiry = {
      ...common,
      eventDays: [
        originalDay,
        {
          ...eventDay,
          id: "day-two",
          date: "2027-01-18",
          startsAt: null,
          endsAt: null,
        },
      ],
    };
    let saved;

    const button = (name) =>
      [...document.querySelectorAll("button")].find(
        (entry) =>
          entry.textContent === name ||
          entry.getAttribute("aria-label") === name,
      );

    function PlanningHarness() {
      const [booking, setBooking] = useState(currentInquiry);

      return createElement(CustomerDayPlanning, {
        booking,
        onSaved: (value) => {
          saved = value;
          setBooking(value);
        },
      });
    }
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(PlanningHarness),
        ),
      ),
    );
    assert.equal(document.querySelectorAll(".planning-day-choice").length, 2);
    assert.doesNotMatch(
      document.body.textContent,
      /PRIVATE_DAY_NOTE|PRIVATE_SERVICE_NOTE/,
    );
    await act(async () =>
      document.querySelectorAll(".planning-day-choice")[1].click(),
    );
    assert.match(document.body.textContent, /Monday, January 18, 2027/);
    await act(async () =>
      document.querySelectorAll(".planning-day-choice")[0].click(),
    );
    failCatalog = true;
    await act(async () => button("Edit").click());
    assert.ok(button("Retry editing"));
    await act(async () => button("Retry editing").click());
    assert.ok(document.querySelector("form.planning-day-editor"));
    assert.ok(
      ![...document.querySelectorAll("input, textarea")].some((field) =>
        /PRIVATE_/.test(field.value),
      ),
    );
    assert.ok(
      document.activeElement ===
        document.querySelector(".planning-day-editor h2"),
    );
    const venueCard = document.querySelector(".planning-venue-card");
    const beforeVenue = venueCard.textContent;
    await act(async () =>
      venueCard.querySelector(".planning-selection-change").click(),
    );
    assert.ok(button("No venue"));
    await act(async () => button("External venue").click());
    await act(async () => button("Save venue").click());
    assert.match(document.body.textContent, /Enter valid venue name/);
    await act(async () =>
      [...document.querySelectorAll(".planning-external-venue-dialog button")]
        .find((item) => item.textContent === "Cancel")
        .click(),
    );
    assert.equal(
      document.querySelector(".planning-venue-card").textContent,
      beforeVenue,
    );
    assert.equal(venueWrites.length, 0);
    const guestInput = document.querySelector('input[name="guestCount"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(guestInput, "30");
      guestInput.dispatchEvent(new browser.Event("input", { bubbles: true }));
    });
    await act(async () =>
      document
        .querySelector("form.planning-day-editor")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.ok(button("Save changes"), document.body.textContent);
    assert.doesNotMatch(
      document.body.textContent,
      /PRIVATE_DAY_NOTE|PRIVATE_SERVICE_NOTE/,
    );
    assert.equal(venueWrites.length, 0);
    await act(async () => button("Save changes").click());
    assert.equal(venueWrites.at(-1).kind, "edit_day");
    assert.doesNotMatch(
      JSON.stringify(venueWrites.at(-1)),
      /PRIVATE_DAY_NOTE|PRIVATE_SERVICE_NOTE/,
    );
    assert.equal(venueWrites.at(-1).payload.day.guestCount, 30);
    assert.equal(venueWrites.at(-1).expectedUpdatedAt, originalDay.updatedAt);
    assert.ok(saved);
    await act(async () => button("Edit").click());
    const nextGuestInput = document.querySelector('input[name="guestCount"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(nextGuestInput, "31");
      nextGuestInput.dispatchEvent(
        new browser.Event("input", { bubbles: true }),
      );
    });
    await act(async () =>
      document
        .querySelector("form.planning-day-editor")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.match(document.body.textContent, /31/);
    currentInquiry = {
      ...currentInquiry,
      eventDays: [
        { ...originalDay, updatedAt: "2026-12-12T00:00:00Z" },
        currentInquiry.eventDays[1],
      ],
    };
    staleWrite = true;
    await act(async () => button("Save changes").click());
    assert.match(document.body.textContent, /This day changed/);
    const writesAtConflict = venueWrites.length;
    assert.ok(!button("Save changes"));
    staleWrite = false;
    await act(async () => button("Load latest plan").click());
    const latestGuestInput = document.querySelector('input[name="guestCount"]');
    assert.equal(latestGuestInput.value, "25");
    assert.equal(venueWrites.length, writesAtConflict);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        "value",
      ).set.call(latestGuestInput, "31");
      latestGuestInput.dispatchEvent(
        new browser.Event("input", { bubbles: true }),
      );
    });
    await act(async () =>
      document
        .querySelector("form.planning-day-editor")
        .dispatchEvent(
          new browser.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    await act(async () => button("Save changes").click());
    assert.equal(venueWrites.length, writesAtConflict + 1);
    assert.equal(venueWrites.at(-1).expectedUpdatedAt, "2026-12-12T00:00:00Z");
    assert.equal(venueWrites.at(-1).payload.day.guestCount, 31);
    const writesBeforeCancel = venueWrites.length;
    await act(async () => button("Cancel day").click());
    assert.match(
      document.querySelector("dialog[open]").textContent,
      /will be cancelled/,
    );
    await act(async () => button("Go back").click());
    assert.ok(!document.querySelector("dialog[open]"));
    assert.equal(venueWrites.length, writesBeforeCancel);
    await act(async () => button("Cancel day").click());
    await act(async () =>
      [...document.querySelector("dialog[open]").querySelectorAll("button")]
        .find((entry) => entry.textContent === "Cancel day")
        .click(),
    );
    assert.equal(venueWrites.at(-1).kind, "cancel");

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
    assert.match(
      document.querySelector("[role=alert]").textContent,
      /Unable to complete the request/,
    );
    assert.ok(button("Try again"));
    assert.ok(
      [...document.querySelectorAll("button")].some(
        (button) => button.getAttribute("aria-label") === "Edit",
      ),
    );
    assert.ok(
      ![...document.querySelectorAll("button")].some(
        (button) => button.textContent === "Request a change",
      ),
    );
    assert.doesNotMatch(
      document.body.textContent,
      /PRIVATE_DAY_NOTE|PRIVATE_SERVICE_NOTE/,
    );
    await act(async () =>
      document.querySelectorAll(".planning-day-choice")[1].click(),
    );
    assert.ok(
      ![...document.querySelectorAll("button")].some(
        (button) => button.getAttribute("aria-label") === "Edit",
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
