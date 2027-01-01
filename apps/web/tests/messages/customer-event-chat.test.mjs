import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

async function setupCustomerMessages(t) {
  const window = new Window({ url: "http://localhost/app/messages" });
  const { document } = window;
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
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
  let unmount;
  const saved = new Map();
  t.after(async () => {
    await unmount?.();
    await server.close();
    await window.happyDOM.close();

    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  for (const [key, value] of Object.entries({
    window,
    document,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    MutationObserver: window.MutationObserver,
    HTMLDialogElement: window.HTMLDialogElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  );
  const { CustomerDashboard } = await server.ssrLoadModule(
    "/src/components/workspaces/customer/CustomerDashboard.tsx",
  );
  const { navigateWorkspace, useWorkspaceLocation } =
    await server.ssrLoadModule("/src/lib/navigation/workspace-navigation.ts");
  function Workspace() {
    return createElement(CustomerDashboard, {
      ...useWorkspaceLocation("/app/messages"),
      profileId: "customer",
      userName: "Test",
      userEmail: "tester@example.test",
    });
  }
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  unmount = () => act(async () => root.unmount());

  const navigate = (path) => act(async () => navigateWorkspace(path));

  const mount = () =>
    act(async () =>
      root.render(
        createElement(NotificationProvider, null, createElement(Workspace)),
      ),
    );

  return {
    window,
    document,
    act,
    mount,
    navigate,
    server,
    root,
    createElement,
    NotificationProvider,
  };
}

test("Open chat only opens the requested event, even with a cached inbox", async (t) => {
  const { window, document, act, mount, navigate } =
    await setupCustomerMessages(t);

  const [wedding, birthday] = ["Wedding", "Birthday"].map((eventType) => ({
    eventType,
    id: eventType.toLowerCase(),
    bookingRequestId: "booking-" + eventType,
    bookingRequestReference: "EV-" + eventType,
    customerName: "Test customer",
    lastMessage: null,
    unreadCount: 0,
    updatedAt: "2026-12-01T00:00:00Z",
  }));

  const reads = [];
  const newChat = Promise.withResolvers();
  let lookup;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const { pathname, searchParams } = new URL(input);

    if (pathname === "/v1/notifications")
      return Response.json({
        notifications: [],
        unreadCount: 0,
        nextCursor: null,
      });

    if (pathname === "/v1/messages/conversations") {
      if (options.method === "POST")
        return Response.json(await newChat.promise);

      const bookingRequestId = searchParams.get("bookingRequestId");

      if (bookingRequestId) {
        lookup = Promise.withResolvers();

        return Response.json({
          conversations: await lookup.promise,
          nextCursor: null,
        });
      }

      return Response.json({
        conversations: [wedding, birthday],
        nextCursor: null,
      });
    }

    const conversation = [wedding, birthday].find(
      (row) => pathname === "/v1/messages/conversations/" + row.id,
    );

    if (conversation) {
      reads.push(conversation.id);

      return Response.json({ conversation, messages: [], nextCursor: null });
    }

    return new Response(null, { status: 404 });
  });

  const active = () =>
    document.querySelector(
      ".message-thread-head:has(.message-head-actions) .message-thread-title small",
    )?.textContent;

  const selectWedding = () =>
    act(async () => document.querySelector(".conversation-row").click());

  const openBirthday = () => navigate("/app/messages?request=booking-Birthday");

  await mount();
  await selectWedding();
  assert.equal(active(), "Wedding");
  await navigate("/app/events");
  reads.length = 0;
  await openBirthday();
  assert.equal(active(), undefined);
  assert.equal(document.querySelector("textarea").disabled, true);
  assert.deepEqual(reads, []);
  await act(async () => lookup.resolve([birthday]));
  assert.equal(active(), "Birthday");
  assert.deepEqual(reads, ["birthday"]);

  await selectWedding();
  assert.equal(window.location.search, "");
  await navigate("/app/events");
  await openBirthday();
  await act(async () => lookup.resolve([birthday]));
  assert.equal(active(), "Birthday");

  await navigate("/app/events");
  await openBirthday();
  assert.equal(active(), undefined);
  await act(async () => lookup.resolve([wedding]));
  assert.equal(active(), undefined);
  await act(async () =>
    document.querySelector(".messages-error button").click(),
  );
  await act(async () => lookup.resolve([birthday]));
  assert.equal(active(), "Birthday");

  await navigate("/app/messages?request=unavailable");
  await act(async () => lookup.resolve([]));
  assert.equal(active(), undefined);
  assert.ok(document.querySelector(".messages-error"));
  assert.equal(document.querySelector("textarea").disabled, true);

  await openBirthday();
  await selectWedding();
  await act(async () => lookup.resolve([birthday]));
  assert.equal(active(), "Wedding");

  await act(async () => document.querySelector(".messages-new-chat").click());
  await navigate("/app/events");
  await openBirthday();
  await act(async () => lookup.resolve([birthday]));
  await act(async () =>
    newChat.resolve({ conversation: wedding, messages: [], nextCursor: null }),
  );
  assert.equal(active(), "Birthday");
});

test("Event details loads scoped preparation, discards late responses, and retries on mobile", async (t) => {
  const { window, document, act, mount } = await setupCustomerMessages(t);
  window.happyDOM.setViewport({ width: 1440, height: 900 });
  const timeZone = "Asia/Manila";
  const empty = { timeZone, requirements: [], tasks: [], activities: [] };

  const conversations = ["Wedding", "Birthday", "General message"].map(
    (eventType, index) => ({
      id: `chat-${index}`,
      eventType,
      bookingRequestId: index < 2 ? `event-${index}` : null,
      organizerName: eventType,
      lastMessage: null,
      unreadCount: 0,
      updatedAt: "2026-12-01T00:00:00Z",
    }),
  );

  const slowPreparation = Promise.withResolvers();
  const slowQuote = Promise.withResolvers();
  let firstQuote = true;
  const calls = [];
  let firstWedding = true;
  let firstBirthday = true;
  t.mock.method(globalThis, "fetch", async (input) => {
    const { pathname } = new URL(input);

    if (pathname === "/v1/notifications")
      return Response.json({
        notifications: [],
        unreadCount: 0,
        nextCursor: null,
      });

    if (pathname === "/v1/messages/conversations")
      return Response.json({ conversations, nextCursor: null });

    const conversation = conversations.find(
      ({ id }) => pathname === `/v1/messages/conversations/${id}`,
    );

    if (conversation)
      return Response.json({ conversation, messages: [], nextCursor: null });

    if (
      pathname.startsWith("/v1/booking-requests/event-") &&
      pathname.endsWith("/quotations")
    ) {
      const bookingRequestId = pathname.split("/").at(-2);

      if (bookingRequestId === "event-0" && firstQuote) {
        firstQuote = false;

        return Response.json(await slowQuote.promise);
      }

      return Response.json({
        bookingRequestId,
        quotations: [],
        currentOffer: null,
        nextCursor: null,
      });
    }

    if (pathname.startsWith("/v1/booking-requests/event-")) {
      const bookingId = pathname.split("/").at(-1);

      return Response.json({
        bookingRequest: {
          id: bookingId,
          eventType: conversations.find(
            ({ bookingRequestId }) => bookingId === bookingRequestId,
          ).eventType,
          timeZone,
          status: "accepted",
          inquiryDetails: { contact: { name: "Customer" } },
          eventDays: [
            {
              id: "first",
              date: "2027-02-05",
              venueName: "Garden",
              services: [],
              status: "scheduled",
            },
          ],
        },
      });
    }

    if (pathname.endsWith("/preparation")) {
      calls.push(pathname.split("/").at(-2));

      if (pathname.includes("/chat-0/")) {
        if (firstWedding) {
          firstWedding = false;

          return Response.json(await slowPreparation.promise);
        }

        return Response.json({
          ...empty,
          requirements: [
            {
              requirement: "Final guest list",
              description: "Include meal preferences",
              isRequired: true,
              dueAt: "2027-02-05T09:00:00.000Z",
              received: true,
            },
          ],
          tasks: [
            {
              task: "Pick a venue",
              isRequired: false,
              dueAt: null,
              completed: true,
            },
          ],
          activities: [
            {
              eventDayId: "first",
              eventDay: "2027-02-05",
              scheduledAt: "2027-02-05T09:00:00.000Z",
              activity: "Sound check",
              description: "Main stage",
            },
            {
              eventDayId: "second",
              eventDay: "2027-02-06",
              scheduledAt: "2027-02-06T09:00:00.000Z",
              activity: "Reception",
              description: null,
            },
          ],
        });
      }

      if (firstBirthday) {
        firstBirthday = false;

        return new Response(null, { status: 503 });
      }

      return Response.json(empty);
    }

    return new Response(null, { status: 404 });
  });

  const click = (element) => act(async () => element.click());

  const detailsButton = () =>
    document.querySelector('button[aria-label="Event details"]');

  const select = (index) =>
    click(document.querySelectorAll(".conversation-row")[index]);

  const customerPreparation = () =>
    document.querySelector(".conversation-preparation");

  await mount();
  await select(0);
  assert.deepEqual(calls, []);
  await click(detailsButton());
  assert.equal(detailsButton().getAttribute("aria-expanded"), "true");
  assert.equal(
    document.querySelectorAll(".message-head-actions button").length,
    1,
  );
  assert.deepEqual(
    [...document.querySelectorAll(".event-tabs [role=tab]")].map(
      (t) => t.textContent,
    ),
    ["Event details", "Current package", "Quotation"],
  );
  assert.equal(
    document.querySelector(".event-tabs [aria-selected=true]").textContent,
    "Event details",
  );
  assert.ok(document.querySelector(".customer-window-chat textarea"));
  assert.equal(
    document.querySelector(".customer-event-window .ui-workspace-head strong")
      .textContent,
    "My event",
  );
  assert.match(
    document.querySelector(".customer-event-details").textContent,
    /Scheduled.*Garden/s,
  );

  assert.doesNotMatch(
    document.querySelector(".customer-event-details").textContent,
    /Your next step|Waiting for the organizer/,
  );
  await select(1);
  await click(detailsButton());
  await act(async () =>
    slowQuote.resolve({
      bookingRequestId: "event-0",
      quotations: [],
      currentOffer: {
        bookingRequestId: "event-0",
        canRespond: true,
        totalAmountMinor: 7200000,
        days: [{}, {}],
      },
    }),
  );
  assert.doesNotMatch(
    document.querySelector(".customer-event-details").textContent,
    /Review your quotation|72,000/,
  );
  assert.match(
    document.querySelector(".conversation-context-error").textContent,
    /Unable to load event preparation/,
  );
  assert.match(
    document.querySelector(".customer-event-details").textContent,
    /Birthday.*Garden.*View full details in My Events/s,
  );
  await act(async () =>
    slowPreparation.resolve({
      ...empty,
      tasks: [
        {
          task: "Previous chat",
          isRequired: true,
          dueAt: null,
          completed: false,
        },
      ],
    }),
  );
  assert.doesNotMatch(document.body.textContent, /Previous chat/);

  await select(2);
  assert.ok(!customerPreparation());
  assert.ok(!detailsButton());
  assert.deepEqual(calls, ["chat-0", "chat-1"]);

  await act(async () =>
    window.happyDOM.setViewport({ width: 390, height: 844 }),
  );
  await select(1);
  firstBirthday = true;
  await click(detailsButton());
  assert.equal(
    document.querySelector(".customer-event-window .ui-workspace-head strong")
      .textContent,
    "My event",
  );
  await click(document.querySelector(".conversation-context-error button"));
  assert.ok(document.activeElement === customerPreparation());
  assert.match(customerPreparation().textContent, /No planning shared yet/);
  assert.deepEqual(calls, ["chat-0", "chat-1", "chat-1", "chat-1"]);

  await click(
    document.querySelector('button[aria-label="Close event details"]'),
  );
  assert.ok(!customerPreparation());
  await select(0);
  await click(detailsButton());
  const preparation = customerPreparation();
  assert.match(
    preparation.textContent,
    /Final guest list.*Include meal preferences.*Required.*Received.*Due.*5:00\s*PM/is,
  );
  assert.match(
    preparation.textContent,
    /Pick a venue.*Optional.*Completed.*Times use Asia\/Manila.*Sound check.*Reception/s,
  );
  assert.deepEqual(
    [...preparation.querySelectorAll("h5 time")].map((date) => date.dateTime),
    ["2027-02-05", "2027-02-06"],
  );
  assert.ok(!preparation.querySelector("button"));
  assert.deepEqual(calls, ["chat-0", "chat-1", "chat-1", "chat-1", "chat-0"]);
});

test("customer event next steps and quotation states", async (t) => {
  const {
    window,
    document,
    act,
    server,
    root,
    createElement,
    NotificationProvider,
  } = await setupCustomerMessages(t);
  const { ConversationContext } = await server.ssrLoadModule(
    "/src/components/messages/ConversationContext.tsx",
  );
  const day = {
    id: "day",
    date: "2027-01-10",
    status: "requested",
    venueName: null,
    services: [],
  };
  const requirement = {
    requirement: "Guest list",
    isRequired: true,
    received: false,
    dueAt: "2027-01-02T04:00:00Z",
  };
  const empty = {
    timeZone: "Asia/Manila",
    requirements: [],
    tasks: [],
    activities: [],
  };
  const offer = {
    id: "quotation-3",
    bookingRequestId: "event",
    totalAmountMinor: 7200000,
    version: 3,
    status: "sent",
    days: [day],
    canRespond: true,
    canWithdraw: false,
    customerResponse: null,
    withdrawnAt: null,
  };
  let booking, quote, prep, failQuote, quoteGate, prepGate;
  const packageDays = [];
  const venueWrites = [];

  t.mock.method(globalThis, "fetch", async (input, options) => {
    const { pathname } = new URL(input);

    if (pathname.endsWith("/mine/change-requests"))
      return Response.json({ requests: [] });

    if (pathname === "/v1/organizer-directory")
      return Response.json({
        organizers: [
          { id: "organizer", slug: "organizer", name: "Test Events" },
        ],
      });

    if (pathname === "/v1/organizers/organizer/catalog")
      return Response.json({
        organizer: { id: "organizer", slug: "organizer", name: "Test Events" },
        items: [],
      });

    if (pathname.endsWith("/days/day/requested-change")) {
      venueWrites.push(JSON.parse(options.body));

      return Response.json({ bookingRequest: booking });
    }

    if (pathname.endsWith("/quotations") && failQuote) {
      failQuote = false;

      return new Response(null, { status: 503 });
    }

    if (pathname.endsWith("/quotations")) await quoteGate?.promise;

    if (pathname.endsWith("/preparation")) await prepGate?.promise;

    if (pathname.endsWith("/quotations"))
      return Response.json({
        bookingRequestId: "event",
        quotations: quote ? [quote] : [],
        currentOffer: quote,
      });

    if (pathname.endsWith("/preparation")) return Response.json(prep);

    if (pathname.endsWith("/booking-requests/event/package")) {
      packageDays.push(new URL(input).searchParams.get("eventDayId"));

      return Response.json({ package: null });
    }

    if (pathname.endsWith("/booking-requests/event"))
      return Response.json({ bookingRequest: booking });

    return new Response(null, { status: 404 });
  });
  let key = 0;

  const render = async (config = {}) => {
    booking = {
      id: "event",
      organizerId: "organizer",
      updatedAt: "2026-12-11T00:00:00Z",
      eventType: "Wedding",
      timeZone: "Asia/Manila",
      status:
        config.status === "closed" ? "pending" : (config.status ?? "accepted"),
      salesMilestone: config.status === "closed" ? "inquiry_closed" : undefined,
      inquiryDetails: config.inquiry ?? {},
      eventDays: config.days ?? [day],
    };
    quote = config.quote ?? null;
    failQuote = config.failQuote ?? false;
    quoteGate = config.quoteGate;
    prepGate = config.prepGate;
    prep = config.prep === undefined ? empty : config.prep;
    await act(async () =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(ConversationContext, {
            key: ++key,
            bookingId: "event",
            conversationId: "chat",
            admin: false,
            view: "details",
            panelId: "panel",
            onClose() {},
          }),
        ),
      ),
    );
  };

  const text = () =>
    document.querySelector(".customer-event-details").textContent;

  await render({
    status: "needs_details",
    quote: offer,
    prep: { ...empty, requirements: [requirement] },
  });
  assert.match(text(), /Review your quotation/);
  assert.doesNotMatch(
    text(),
    /Reply with more details|Guest list needed|Agreed total/,
  );
  await render({
    status: "needs_details",
    prep: { ...empty, requirements: [requirement] },
  });
  assert.match(text(), /Reply with more details/);
  assert.doesNotMatch(text(), /Guest list needed/);
  await render({
    prep: {
      ...empty,
      requirements: [requirement, { ...requirement, requirement: "Menu" }],
    },
  });
  assert.match(text(), /Guest list needed/);
  assert.match(
    text(),
    /Due Jan 2, 2027\. Reply in this chat\. 1 more in Shared planning\./,
  );
  await render({
    prep: { ...empty, requirements: [{ ...requirement, dueAt: null }] },
  });
  assert.match(text(), /Guest list neededReply in this chat/);
  await render({
    prep: {
      ...empty,
      requirements: [
        { ...requirement, isRequired: false },
        { ...requirement, received: true },
      ],
      tasks: [
        { task: "Task", isRequired: true, completed: false, dueAt: null },
      ],
    },
  });
  assert.doesNotMatch(text(), /Your next step/);

  for (const status of ["declined", "cancelled", "closed"]) {
    await render({ status, quote: offer });
    assert.doesNotMatch(text(), /Your next step/);
  }

  const accepted = {
    ...offer,
    canRespond: false,
    canWithdraw: true,
    customerResponse: "accepted",
  };
  await render({ quote: { ...accepted, payment: { canPay: true } } });
  assert.match(text(), /Quotation accepted/);
  assert.doesNotMatch(text(), /Waiting for the organizer/);
  await render({ quote: accepted });
  assert.match(text(), /Waiting for the organizer to confirm your booking\./);
  assert.match(text(), /Agreed total/);
  await render({ quote: { ...accepted, status: "outdated" } });
  assert.doesNotMatch(
    text(),
    /Agreed total|Waiting for the organizer|Quotation accepted/,
  );
  await render({
    quote: accepted,
    days: [day, { ...day, id: "second", date: "2027-01-11" }],
  });
  assert.match(text(), /Waiting for the organizer to confirm your booking\./);

  for (const response of ["declined", "changes_requested", null]) {
    await render({ quote: { ...accepted, customerResponse: response } });
    assert.match(text(), /Quotation version 3/);
    assert.doesNotMatch(text(), /Agreed total|Waiting for the organizer/);
  }

  await render({ quote: { ...accepted, withdrawnAt: "2027-01-01" } });
  assert.match(text(), /Quotation version 3/);
  assert.doesNotMatch(text(), /Agreed total|Waiting for the organizer/);
  await render();
  assert.doesNotMatch(text(), /Quotation version|Agreed total/);
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Edit event day")
      .click(),
  );
  await act(async () =>
    [...document.querySelectorAll('input[name="change-kind"]')][2].click(),
  );
  await act(async () => {
    const select = document.querySelector(".day-change-form select");
    select.value = "customer_provided";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });

  const venueInputs = [
    ...document.querySelectorAll(".day-change-form input"),
  ].filter((input) => input.type === "text");

  await act(async () => {
    document
      .querySelector("form.day-change-form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.ok(document.activeElement === venueInputs[0]);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(venueInputs[0], " Hotel ");
    venueInputs[0].dispatchEvent(new window.Event("input", { bubbles: true }));
    setter.call(venueInputs[1], " Address ");
    venueInputs[1].dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector("form.day-change-form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
  assert.deepEqual(venueWrites[0], {
    kind: "venue_change",
    expectedUpdatedAt: booking.updatedAt,
    payload: {
      venueKind: "customer_provided",
      customerVenue: { name: "Hotel", address: "Address", instructions: null },
    },
  });
  await render({ status: "needs_details", quote: offer, failQuote: true });
  assert.match(text(), /Unable to load quotation.*Reply with more details/s);

  const retry = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Try again",
  );

  await act(async () => retry.click());
  assert.ok(document.activeElement !== document.body);
  assert.match(text(), /Review your quotation/);
  await render({ quote: { ...offer, days: [day, day] } });
  assert.match(text(), /₱72,000 for all event days/);
  assert.doesNotMatch(text(), /Quotation version|Agreed total/);
  await render({
    status: "needs_details",
    quote: { ...offer, expiresAt: "2000-01-01T00:00:00Z" },
  });
  assert.match(text(), /Quotation expired/);
  assert.doesNotMatch(text(), /Review your quotation/);
  await render({
    quote: { ...accepted, canWithdraw: false },
    days: [{ ...day, status: "scheduled" }],
  });
  assert.match(text(), /Agreed total/);
  assert.doesNotMatch(text(), /Waiting for the organizer/);
  await render({ prep: null });
  assert.doesNotMatch(text(), /No planning shared yet|Shared planning/);
  await render({ prep: { ...empty, requirements: [requirement] } });
  const planning = document.querySelector(".conversation-preparation details");
  assert.equal(planning.open, false);
  assert.match(planning.textContent, /Customer Requirements/);
  assert.doesNotMatch(planning.textContent, /Checklist|Event Timeline/);

  const press = (label) =>
    act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === label)
        .click(),
    );

  await render({ quote: offer });
  // The details action changes the active tab without opening another modal.
  quote = null;
  await press("Review quotation");
  assert.equal(
    document.querySelector(".event-tabs [aria-selected=true]").textContent,
    "Quotation",
  );
  assert.equal(document.querySelectorAll("dialog[open]").length, 1);
  await render({ quote: accepted });
  quote = null;
  await press("View quotation");
  assert.equal(
    document.querySelector(".event-tabs [aria-selected=true]").textContent,
    "Quotation",
  );

  const pendingQuote = Promise.withResolvers();
  await render({
    status: "needs_details",
    quote: offer,
    quoteGate: pendingQuote,
  });
  assert.match(text(), /Wedding/);
  assert.doesNotMatch(text(), /Your next step/);
  await act(async () => pendingQuote.resolve());
  assert.match(text(), /Review your quotation/);

  const pendingPlanning = Promise.withResolvers();
  await render({
    quote: accepted,
    prep: { ...empty, requirements: [requirement] },
    prepGate: pendingPlanning,
  });
  assert.match(text(), /Agreed total/);
  assert.doesNotMatch(text(), /Your next step|Waiting for the organizer/);
  await act(async () => pendingPlanning.resolve());
  assert.match(text(), /Guest list needed/);
  assert.doesNotMatch(text(), /Waiting for the organizer/);

  await render({
    quote: { ...accepted, bookingRequestId: "another-event" },
  });
  assert.match(text(), /Unable to load quotation/);
  assert.doesNotMatch(text(), /Agreed total/);

  await render({
    inquiry: { budget: "50000", notes: "Near the sea" },
    days: [
      {
        ...day,
        id: "late",
        date: "2027-01-12",
        status: "postponed",
        venueName: "Hall",
        venueIsSeparate: false,
        packageVenueName: "Hall",
      },
      {
        ...day,
        id: "early",
        date: "2027-01-09",
        status: "moved",
        venueName: "Garden",
        venueIsSeparate: true,
        guestCount: 22,
        packageMaxGuests: 20,
        venueIncludedMinutes: 180,
        venueExcessMinutes: 60,
        startsAt: "2027-01-09T08:00:00Z",
        endsAt: "2027-01-09T12:00:00Z",
        replacementEventDayId: "late",
        packageName: "Garden package",
        services: [
          { name: "Acoustic Duo", requestedHours: 4 },
          { name: "Grazing Table", requestedPax: 30 },
        ],
      },
      { ...day, id: "half", startsAt: "2027-01-10T08:00:00Z", endsAt: null },
    ],
  });

  const dayText = [...document.querySelectorAll(".customer-event-day")].map(
    (section) => section.textContent,
  );

  assert.equal(dayText.length, 3);
  assert.match(
    dayText[0],
    /January 9, 2027.*4:00 PM to 8:00 PM.*Moved.*Replacement date · .*12.*Garden · 3 hr included \+ 1 hr overtime.*Guests22 \(20 included \+ 2 additional\).*Garden package.*Acoustic Duo · 4 h.*Grazing Table · 30 pax/is,
  );
  assert.match(
    dayText[1],
    /January 10, 2027.*Requested.*Venue to be arranged/s,
  );
  assert.doesNotMatch(
    dayText[1],
    /guests|AM|PM|Time to be arranged|Package and services/,
  );
  assert.match(
    dayText[2],
    /January 12, 2027.*Postponed.*Hall · included in package/s,
  );

  const budget = document.querySelector(".customer-event-budget");
  assert.equal(budget.open, false);
  assert.match(budget.textContent, /Your budget: .*50,000/s);
  assert.match(
    document.querySelector(".customer-event-note").textContent,
    /Your note.*Near/s,
  );
  await press("Garden package");
  assert.equal(
    document.querySelector(".event-tabs [aria-selected=true]").textContent,
    "Current package",
  );
  assert.equal(
    document.querySelector('select[aria-label="Event day"]').value,
    "early",
  );
  assert.deepEqual(packageDays, ["early"]);
  assert.match(text(), /No package selected for this day/);
  await press("Event details");
  await press("Current package");
  assert.equal(
    document.querySelector('select[aria-label="Event day"]').value,
    "early",
  );
  assert.deepEqual(packageDays, ["early", "early"]);
  await render();
  assert.doesNotMatch(text(), /Your budget|Your note/);
  assert.doesNotMatch(text(), /agreed/i);
});
