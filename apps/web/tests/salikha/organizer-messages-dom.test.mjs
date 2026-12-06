import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const organizerId = "8376376e-a29c-47dd-bec6-675f0382e890";

const workspaceHref = `/app/organizers/${organizerId}`;

const organizer = {
  id: organizerId,
  name: "Synthetic Events",
  slug: "synthetic",
};

const inboxPath = `${workspaceHref}/messages`;

const conversationId = "linked";

const message = (id, body, createdAt, senderRole = "customer") => ({
  id,
  body,
  senderRole,
  createdAt,
  images: [],
});

const older = message("first", "First message", "2026-12-01T01:00:00Z");

const latest = message("latest", "Latest message", "2026-12-01T02:00:00Z");

const linked = {
  id: conversationId,
  customerName: "Synthetic Customer",
  eventType: "Wedding",
  bookingRequestId: "synthetic-inquiry",
  unreadCount: 2,
  lastMessage: latest,
  updatedAt: latest.createdAt,
};

const general = {
  ...linked,
  id: "general",
  customerName: "General Customer",
  eventType: null,
  bookingRequestId: null,
  unreadCount: 3,
};

const reply = message(
  "reply",
  "Synthetic reply",
  "2026-12-01T03:00:00Z",
  "admin",
);

const originalFetch = globalThis.fetch;
let browser,
  server,
  cache,
  act,
  createElement,
  createRoot,
  Operations,
  Inbox,
  root,
  container;
let requests, unread, hasReply, failReply, empty, failInbox;
let shared, aiEnabled, aiVersion;

before(async () => {
  browser = new Window({ url: `http://localhost${inboxPath}` });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "IntersectionObserver",
    "getComputedStyle",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "salikha-messages-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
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
  ({ OrganizerOperations: Operations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerOperations.tsx",
  ));
  ({ OrganizerInbox: Inbox } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/OrganizerInbox.tsx",
  ));
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    const workspacePrefix = `/v1/organizer-workspaces/${organizerId}`;
    const path = url.pathname.startsWith(workspacePrefix)
      ? url.pathname.slice(workspacePrefix.length)
      : url.pathname.replace("/v1/organizer-operations", "");

    if (!path.startsWith("/conversations"))
      return Response.json(
        { error: "Unavailable in fixture" },
        { status: 404 },
      );

    if (url.pathname.startsWith("/v1/organizer-operations"))
      assert.equal(options.headers["X-Organizer-Id"], organizerId);

    const cursor = url.searchParams.get("cursor");
    const body = options.body && JSON.parse(options.body);
    requests.push({ path, cursor, body, method: options.method });

    const aiState = () => ({ aiEnabled, aiVersion, aiHandoff: null });

    const current = {
      ...linked,
      ...aiState(),
      sharedWithOrganizer: shared,
      unreadCount: unread,
      lastMessage: hasReply ? reply : latest,
    };

    if (path === "/conversations" && !failInbox) {
      return Response.json({
        conversations: empty ? [] : cursor ? [general] : [current],
        nextCursor: cursor || empty ? null : "next-inbox",
      });
    }

    if (path === "/conversations")
      return Response.json({ error: "Inbox offline" }, { status: 503 });

    if (path === "/conversations/linked") {
      unread = 0;

      return Response.json({
        conversation: { ...current, unreadCount: 0 },
        messages: cursor ? [older] : hasReply ? [latest, reply] : [latest],
        nextCursor: cursor ? null : "older-thread",
      });
    }

    if (path === "/conversations/linked/messages") {
      if (failReply) {
        return Response.json({ error: "Reply interrupted" }, { status: 503 });
      }

      hasReply = true;

      if (aiEnabled) aiVersion++;

      aiEnabled = false;

      return Response.json({ message: reply, ...aiState() }, { status: 201 });
    }

    if (path === "/conversations/linked/ai") {
      if (body.expectedAiVersion !== aiVersion)
        return Response.json(
          { error: "Conversation changed. Refresh and try again." },
          { status: 409 },
        );

      aiEnabled = body.aiEnabled;
      aiVersion++;

      return Response.json(aiState());
    }

    return Response.json({ error: "Conversation not found" }, { status: 404 });
  };
});

after(async () => {
  if (root) await act(async () => root.unmount());

  globalThis.fetch = originalFetch;
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function reset() {
  requests = [];
  unread = 2;
  hasReply = false;
  failReply = false;
  empty = false;
  failInbox = false;
  shared = false;
  aiEnabled = false;
  aiVersion = 1;
}

async function mount(id, canToggleAi = true, alternateInbox = false) {
  if (root) await act(async () => root.unmount());

  container?.remove();
  browser.history.replaceState(
    null,
    "",
    id === undefined ? inboxPath : `${inboxPath}?conversation=${id}`,
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(alternateInbox ? Inbox : Operations, {
        section: "messages",
        organizerId,
        organizerSlug: "synthetic",
        workspaceHref,
        conversationId: id,
        canToggleAi,
        organizer,
        organizers: [organizer],
      }),
    ),
  );
}

function find(selector, text) {
  const node = Array.from(container.querySelectorAll(selector)).find(
    (element) => element.textContent.includes(text),
  );

  assert.ok(node, `Missing ${selector} containing "${text}"`);

  return node;
}

async function click(selector, text) {
  await act(async () => find(selector, text).click());
}

async function browserBack() {
  await act(async () => {
    browser.history.back();
    await browser.happyDOM.waitUntilComplete();
  });
}

test("landing keeps unread, selection reads one conversation, and browser Back restores the list", async () => {
  reset();
  await mount();
  assert.deepEqual(
    requests.map(({ path }) => path),
    ["/conversations"],
  );
  const row = find("a", "Synthetic Customer");
  assert.equal(row.querySelector("time").dateTime, latest.createdAt);
  assert.equal(row.querySelector(".badge").textContent, "2 unread");
  assert.equal(container.querySelector("textarea"), null);

  await click("a", "Synthetic Customer");
  assert.equal(browser.location.search, "?conversation=linked");
  assert.equal(row.hasAttribute("aria-current"), true);
  assert.equal(row.querySelector(".badge"), null);
  assert.equal(unread, 0);
  assert.equal(
    find("a", "View inquiry").pathname,
    `${workspaceHref}/bookings/synthetic-inquiry`,
  );
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Conversation",
  );

  await browserBack();
  assert.equal(browser.location.search, "");
  assert.equal(container.querySelector("textarea"), null);
  assert.equal(document.activeElement, row);

  await click("button", "Next");
  assert.match(container.textContent, /General inquiry/);
  assert.equal(
    find("a", "General Customer").querySelector(".badge").textContent,
    "3 unread",
  );
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Conversations",
  );
  assert.equal(requests.at(-1).cursor, "next-inbox");
});

test("deep link retains chronological history and retries a reply with the same request ID", async () => {
  reset();
  await mount(conversationId);
  await click("button", "Load earlier messages");

  const text = () =>
    [...container.querySelectorAll('[role="log"] article p')].map(
      (node) => node.textContent,
    );

  assert.deepEqual(text(), [older.body, latest.body]);

  const textarea = container.querySelector("textarea");
  textarea.focus();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(textarea, reply.body);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  failReply = true;
  await click("button", "Send reply");
  assert.equal(textarea.value, reply.body);
  assert.match(container.textContent, /Reply interrupted/);
  failReply = false;
  await click("button", "Retry reply");

  const posts = requests.filter(({ body }) => body);

  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0].body, posts[1].body);
  assert.deepEqual(text(), [older.body, latest.body, reply.body]);
  assert.equal(textarea.value, "");
  assert.equal(document.activeElement, textarea);

  await mount(conversationId);
  assert.deepEqual(text(), [latest.body, reply.body]);
});

test("organizer admins can resume AI in a shared thread and see it pause on a staff reply", async () => {
  reset();

  await mount(conversationId);
  assert.doesNotMatch(container.textContent, /Turn AI on/);
  shared = true;
  await mount(conversationId, false);
  assert.doesNotMatch(container.textContent, /Turn AI on/);
  await mount(conversationId);

  aiVersion++;
  await click("button", "Turn AI on");
  assert.match(container.textContent, /Conversation changed/);
  await click("button", "Turn AI on");

  const patch = requests.findLast(({ method }) => method === "PATCH");

  assert.equal(patch.path, "/conversations/linked/ai");
  assert.deepEqual(patch.body, { aiEnabled: true, expectedAiVersion: 2 });
  find("button", "Turn AI off");

  const textarea = container.querySelector("textarea");
  const { set } = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  );
  await act(async () => {
    set.call(textarea, reply.body);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("button", "Send reply");
  find("button", "Turn AI on");
});

test("the standalone organizer inbox also shows the AI action to an admin of a shared thread", async () => {
  reset();
  shared = true;
  await mount(conversationId, false, true);
  assert.doesNotMatch(container.textContent, /Turn AI on/);
  await mount(conversationId, true, true);
  await click("button", "Turn AI on");
  find("button", "Turn AI off");
  assert.deepEqual(requests.find(({ method }) => method === "PATCH")?.body, {
    aiEnabled: true,
    expectedAiVersion: 1,
  });
});

test("missing conversations cannot expose a composer and an empty or failed list stays actionable", async () => {
  reset();
  failInbox = true;
  await mount("unavailable");
  assert.match(container.textContent, /Conversation not found/);
  assert.match(container.textContent, /Inbox offline/);
  assert.equal(container.querySelector("textarea"), null);
  failInbox = false;
  empty = true;
  await act(async () =>
    container.querySelector(".organizer-messages-inbox button").click(),
  );
  assert.match(container.textContent, /No conversations yet/);

  await mount("");
  assert.match(container.textContent, /This conversation is unavailable/);
  assert.equal(container.querySelector("textarea"), null);
  assert.equal(
    requests.filter(({ path }) => path !== "/conversations").length,
    1,
  );
});
