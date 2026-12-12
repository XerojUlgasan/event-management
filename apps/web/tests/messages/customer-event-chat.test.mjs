import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("Open chat only opens the requested event, even with a cached inbox", async (t) => {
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

      const reference = searchParams.get("reference");

      if (reference) {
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

  const active = () =>
    document.querySelector(".message-event-context strong")?.textContent;

  const selectWedding = () =>
    act(async () => document.querySelector(".conversation-row").click());

  const openBirthday = () => navigate("/app/messages?request=EV-Birthday");

  await act(async () =>
    root.render(
      createElement(NotificationProvider, null, createElement(Workspace)),
    ),
  );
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
