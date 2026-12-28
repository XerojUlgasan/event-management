import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const window = new Window({ url: "http://localhost/app/messages" });

const container = window.document.createElement("div");

const conversation = {
  id: "customer-thread",
  customerId: "customer",
  customerName: "Example customer",
  lastMessage: null,
  unreadCount: 0,
  updatedAt: "2026-11-19T08:00:00.000Z",
};

let server, act, createElement, createRoot, NotificationProvider;

before(async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-conversation-draft-"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, ws: false },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    logLevel: "silent",
  });
  t.after(async () => {
    await server.close();
    window.close();
    await rm(cacheDir, { recursive: true, force: true });
  });

  for (const [name, value] of Object.entries({
    window,
    document: window.document,
    Event: window.Event,
    HTMLElement: window.HTMLElement,
    HTMLDialogElement: window.HTMLDialogElement,
    MutationObserver: window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }

  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  ({ NotificationProvider } = await server.ssrLoadModule(
    "@event-management/ui",
  ));
  window.document.body.append(container);
});

function fillMessage(textarea, body) {
  const setValue = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  ).set;
  setValue.call(textarea, body);
  textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("customer drafts survive inbox navigation and a failed first send", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );
  const { MessagesWorkspace } = await server.ssrLoadModule(
    "/src/components/messages/MessagesWorkspace.tsx",
  );
  const root = createRoot(container);
  const empty = { title: "Empty", body: "Start a conversation" };
  const sent = [];

  try {
    const render = (conversationOpen, overrides = {}) =>
      root.render(
        createElement(
          NotificationProvider,
          null,
          createElement(MessagesWorkspace, {
            viewerRole: "customer",
            conversations: [conversation],
            activeId: conversation.id,
            onSelect: () => render(true),
            onBack: () => render(false),
            messages: [],
            loading: false,
            error: null,
            async onSend(body, files) {
              sent.push({ body, files });
            },
            conversationOpen,
            listEmpty: empty,
            threadEmpty: empty,
            ...overrides,
          }),
        ),
      );

    await act(async () => render(true));

    const preview = container.querySelector("aside button > span:nth-child(2)");
    const textarea = container.querySelector("textarea");
    const emptyPreview = "SALIKHANo messages yet";
    assert.equal(preview.textContent, emptyPreview);

    await act(async () => fillMessage(textarea, "Hello"));
    assert.equal(
      preview.querySelector(".conversation-draft")?.textContent,
      "Draft",
    );
    const back = container.querySelector(
      '[aria-label="Back to conversations"]',
    );
    assert.ok(back);
    await act(async () => back.click());
    assert.ok(!container.querySelector(".conversation-open"));
    await act(async () => preview.closest("button").click());
    assert.ok(container.querySelector(".conversation-open"));
    assert.equal(textarea.value, "Hello");

    await act(async () => textarea.form.requestSubmit());
    assert.deepEqual(sent, [{ body: "Hello", files: [] }]);
    assert.equal(preview.textContent, emptyPreview);

    const input = container.querySelector('input[type="file"]');
    const file = new File(["image"], "example.png", { type: "image/png" });
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    await act(async () =>
      input.dispatchEvent(new window.Event("change", { bubbles: true })),
    );
    assert.equal(
      preview.querySelector(".conversation-draft")?.textContent,
      "Draft",
    );
    await act(async () =>
      container
        .querySelector('button[aria-label="Remove example.png"]')
        .click(),
    );
    assert.equal(preview.textContent, emptyPreview);

    const firstMessages = [];
    await act(async () =>
      render(true, {
        modernWorkspace: true,
        newConversation: true,
        newChatRequested: true,
        activeId: null,
        onSendNewConversation: async (body, files) => {
          firstMessages.push({ body, files });

          if (firstMessages.length === 1) throw new Error("Try again");

          render(true, { modernWorkspace: true });

          return true;
        },
      }),
    );
    assert.ok(container.querySelector(".messages-welcome"));
    const welcomeDraft = container.querySelector("textarea");
    const welcomeFile = new File(["image"], "venue.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [welcomeFile] });
    await act(async () => {
      input.dispatchEvent(new window.Event("change", { bubbles: true }));
      fillMessage(welcomeDraft, "Can you help with my event?");
    });
    await act(async () => welcomeDraft.form.requestSubmit());
    assert.ok(container.querySelector(".messages-welcome"));
    assert.equal(welcomeDraft.value, "Can you help with my event?");
    assert.ok(container.querySelector('button[aria-label="Remove venue.png"]'));
    assert.ok(container.querySelector(".messages-send-error"));
    await act(async () => fillMessage(welcomeDraft, "Updated message"));
    assert.ok(!container.querySelector(".messages-send-error"));
    await act(async () =>
      fillMessage(welcomeDraft, "Can you help with my event?"),
    );
    await act(async () => welcomeDraft.form.requestSubmit());
    assert.deepEqual(firstMessages, [
      { body: "Can you help with my event?", files: [welcomeFile] },
      { body: "Can you help with my event?", files: [welcomeFile] },
    ]);
    assert.ok(!container.querySelector(".messages-welcome"));
    assert.ok(container.querySelector("textarea") === welcomeDraft);
    assert.ok(window.document.activeElement === welcomeDraft);
  } finally {
    await act(async () => root.unmount());
  }
});

async function renderCustomer(
  t,
  { path = "/app/messages", width = 1280, bookingLookup } = {},
) {
  window.happyDOM.setViewport({ width });
  window.history.replaceState(null, "", path);

  const booking = {
    id: "booking",
    eventType: "Wedding",
    eventDays: [
      { id: "day", date: "2099-06-12", status: "requested", services: [] },
    ],
    inquiryDetails: { budget: null, notes: null },
    status: "needs_details",
    timeZone: "Asia/Manila",
  };
  const original = {
    ...conversation,
    id: "original",
    organizerId: "organizer",
    organizerName: "Wedding organizer",
    bookingRequestId: booking.id,
    eventType: booking.eventType,
  };
  const conversations = [conversation, original];
  const reads = [];
  const posts = [];

  t.mock.method(globalThis, "fetch", async (input, options) => {
    const { pathname, searchParams } = new URL(input);

    if (options.method === "POST") {
      const { body, conversationId, requestId } = JSON.parse(options.body);
      posts.push({ pathname, conversationId, body });

      if (pathname !== "/v1/messages/conversation/messages")
        return new Response(null, { status: 404 });

      return Response.json(
        {
          message: {
            id: requestId,
            body,
            senderRole: "customer",
            senderName: conversation.customerName,
            createdAt: conversation.updatedAt,
          },
        },
        { status: 201 },
      );
    }

    if (pathname === "/v1/notifications")
      return Response.json({
        notifications: [],
        unreadCount: 0,
        nextCursor: null,
      });

    if (pathname === "/v1/booking-requests/mine")
      return Response.json({ bookingRequests: [booking], nextCursor: null });

    if (pathname === "/v1/messages/conversations") {
      const bookingRequestId = searchParams.get("bookingRequestId");

      if (bookingRequestId) await bookingLookup;

      return Response.json({
        conversations: conversations.filter(
          (item) =>
            !bookingRequestId || item.bookingRequestId === bookingRequestId,
        ),
        nextCursor: null,
      });
    }

    const thread = conversations.find(
      (item) => pathname === `/v1/messages/conversations/${item.id}`,
    );

    if (thread) {
      reads.push(thread.id);

      return Response.json({
        conversation: thread,
        messages: [],
        nextCursor: null,
      });
    }

    return new Response(null, { status: 404 });
  });

  const { CustomerDashboard } = await server.ssrLoadModule(
    "/src/components/workspaces/customer/CustomerDashboard.tsx",
  );
  const { useWorkspaceLocation, navigateWorkspace } =
    await server.ssrLoadModule("/src/lib/navigation/workspace-navigation.ts");

  function Customer() {
    return createElement(CustomerDashboard, {
      ...useWorkspaceLocation(path),
      profileId: conversation.customerId,
      userName: conversation.customerName,
    });
  }

  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
  });
  await act(async () =>
    root.render(
      createElement(NotificationProvider, null, createElement(Customer)),
    ),
  );

  return { reads, posts, navigateWorkspace };
}

async function clickButton(label) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === label,
  );

  assert.ok(button, `Missing button: ${label}`);
  await act(async () => button.click());
}

test("mobile Back restores the customer inbox and stops reading the hidden thread on focus", async (t) => {
  const style = window.document.createElement("style");
  style.textContent = await readFile(
    new URL("../../src/styles/messages/messages-layout.css", import.meta.url),
    "utf8",
  );
  window.document.head.append(style);
  t.after(() => style.remove());

  const { reads } = await renderCustomer(t, {
    path: "/app/messages?conversation=original",
    width: 390,
  });

  const focus = () =>
    act(async () => window.dispatchEvent(new window.Event("focus")));

  const inbox = container.querySelector('[aria-label="Conversations"]');
  assert.equal(window.getComputedStyle(inbox).display, "none");
  await focus();
  assert.deepEqual(reads, ["original", "original"]);

  await clickButton("Back to conversations");
  await focus();
  assert.deepEqual(reads, ["original", "original"]);
  assert.equal(window.location.pathname, "/app/messages");
  assert.equal(window.location.search, "");
  assert.equal(inbox.hasAttribute("inert"), false);
  assert.equal(window.getComputedStyle(inbox).display, "flex");
  const nav = container.querySelector('nav[aria-label="Customer workspace"]');
  assert.notEqual(window.getComputedStyle(nav).display, "none");
  assert.equal(
    window.getComputedStyle(
      container.querySelector('[aria-label="Conversation"]'),
    ).display,
    "none",
  );
});

test("mobile New chat returns to the general inbox", async (t) => {
  await renderCustomer(t, { width: 390 });
  await clickButton("New chat");
  assert.ok(container.querySelector(".conversation-open .messages-welcome"));
  await clickButton("Back to conversations");
  assert.ok(!container.querySelector(".conversation-open"));
  assert.ok(container.querySelector(".conversation-row"));
});

test("opening a booking after New chat replies to its conversation without creating another", async (t) => {
  const lookup = Promise.withResolvers();
  const { posts } = await renderCustomer(t, { bookingLookup: lookup.promise });
  assert.ok(!container.querySelector(".messages-layout-toolbar"));
  await clickButton("New chat");
  assert.ok(container.querySelector(".messages-welcome"));

  await clickButton("My events");
  assert.equal(window.location.pathname, "/app/events");
  await act(async () =>
    container.querySelector(".customer-day-menu summary").click(),
  );
  await clickButton("Open chat");
  assert.equal(window.location.pathname, "/app/messages");
  assert.equal(window.location.search, "?request=booking");
  assert.equal(container.querySelector("textarea").disabled, true);

  await act(async () => lookup.resolve());
  const textarea = container.querySelector("textarea");
  assert.equal(textarea.disabled, false);
  await act(async () => fillMessage(textarea, "Any updates?"));
  await clickButton("Send message");
  assert.deepEqual(posts, [
    {
      pathname: "/v1/messages/conversation/messages",
      conversationId: "original",
      body: "Any updates?",
    },
  ]);
  assert.equal(window.location.search, "?conversation=original");
  assert.equal(
    container.querySelector(".message-thread-name").textContent,
    "Wedding organizer",
  );
});

test("a missing booking ID disables replies to the previously open conversation", async (t) => {
  const { navigateWorkspace } = await renderCustomer(t);
  assert.equal(container.querySelector("textarea").disabled, false);
  await act(async () =>
    navigateWorkspace("/app/messages?request=missing-booking"),
  );
  assert.equal(container.querySelector("textarea").disabled, true);
  assert.match(
    container.querySelector('[role="alert"]')?.textContent ?? "",
    /Unable to find this booking conversation/,
  );
});
