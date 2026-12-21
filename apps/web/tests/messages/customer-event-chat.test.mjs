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

  return { window, document, act, mount, navigate };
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
    document.querySelector(".message-event-context strong")?.textContent;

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
    document.querySelector(".conversation-details-sidebar h2").textContent,
    "Event details",
  );
  assert.match(
    document.querySelector(".conversation-details").textContent,
    /Requested venue.*Garden/s,
  );

  await select(1);
  await click(detailsButton());
  assert.match(
    document.querySelector(".conversation-context-error").textContent,
    /Unable to load event preparation/,
  );
  assert.match(
    document.querySelector(".conversation-details").textContent,
    /Birthday.*Requested venue.*Garden.*View in My Events/s,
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
  assert.equal(customerPreparation(), null);
  assert.equal(detailsButton(), null);
  assert.deepEqual(calls, ["chat-0", "chat-1"]);

  await act(async () =>
    window.happyDOM.setViewport({ width: 390, height: 844 }),
  );
  await select(1);
  firstBirthday = true;
  await click(detailsButton());
  assert.equal(
    document.querySelector(".conversation-context-drawer h2").textContent,
    "Event details",
  );
  await click(document.querySelector(".conversation-context-error button"));
  assert.equal(document.activeElement, customerPreparation());
  assert.deepEqual(
    [...customerPreparation().querySelectorAll("h4")].map(
      (section) => section.textContent,
    ),
    ["Customer Requirements", "Checklist", "Event Timeline"],
  );
  assert.match(
    customerPreparation().textContent,
    /No requirements shared yet.*No tasks shared yet.*No activities shared yet/s,
  );
  assert.deepEqual(calls, ["chat-0", "chat-1", "chat-1", "chat-1"]);

  await click(document.querySelector('button[aria-label="Close panel"]'));
  assert.equal(customerPreparation(), null);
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
  assert.equal(preparation.querySelector("button"), null);
  assert.deepEqual(calls, ["chat-0", "chat-1", "chat-1", "chat-1", "chat-0"]);
});
