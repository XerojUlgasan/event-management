import assert from "node:assert/strict";
import test from "node:test";
import {
  createMyConversation,
  createMyStorefrontConversation,
  getMyConversation,
} from "../../src/lib/data/messages/conversations";
import {
  claimGuestChat,
  startGuestChat,
} from "../../src/lib/data/messages/guest";
import { openStorefrontGuestChat } from "../../src/lib/services/messages/guest-thread";

test("conversation requests select their owner without a kind", async (t) => {
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, options?: RequestInit) => {
      const { pathname, search } = new URL(String(url), "http://test");
      calls.push({
        path: pathname + search,
        method: options?.method,
        body: options?.body ? JSON.parse(String(options.body)) : undefined,
      });

      return Response.json({ conversationId: "claimed-id" });
    },
  );

  await getMyConversation();
  await getMyConversation("organizer");
  await startGuestChat("organizer");
  await createMyConversation();
  await createMyStorefrontConversation("organizer");
  assert.equal((await claimGuestChat("guest-id")).conversationId, "claimed-id");
  assert.deepEqual(calls, [
    { path: "/v1/messages/conversation", method: "GET", body: undefined },
    {
      path: "/v1/messages/conversation?organizerSlug=organizer",
      method: "GET",
      body: undefined,
    },
    {
      path: "/v1/guest/conversation",
      method: "POST",
      body: { organizerSlug: "organizer" },
    },
    { path: "/v1/messages/conversations", method: "POST", body: {} },
    {
      path: "/v1/messages/conversations",
      method: "POST",
      body: { organizerSlug: "organizer" },
    },
    {
      path: "/v1/guest/conversations/guest-id/claim",
      method: "POST",
      body: {},
    },
  ]);
});

test("guest resume validates owner, accepts private history and bootstraps empty or stale caches", async (t) => {
  const storage = new Map([["clemora.guest.storefront:another", "other-id"]]);
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (name: string) => storage.get(name) ?? null,
        setItem: (name: string, value: string) => storage.set(name, value),
      },
    },
  });
  t.after(() =>
    previousWindow
      ? Object.defineProperty(globalThis, "window", previousWindow)
      : Reflect.deleteProperty(globalThis, "window"),
  );

  const calls: string[] = [];
  const current = {
    id: "history-id",
    organizerId: "organizer-id",
    organizerSlug: "organizer",
    isOrganizerAssistant: true,
  };
  let saved: typeof current | null = current;
  let count = 2;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, options?: RequestInit) => {
      calls.push(new URL(String(url), "http://test").pathname);

      if (options?.method === "GET")
        return saved
          ? Response.json({
              conversation: saved,
              guest: { customerMessageCount: count },
            })
          : Response.json({ error: "Expired" }, { status: 410 });

      assert.deepEqual(JSON.parse(String(options?.body)), {
        organizerSlug: "organizer",
      });

      return Response.json({
        conversation: current,
        guest: { customerMessageCount: 2 },
      });
    },
  );

  const open = () => openStorefrontGuestChat("organizer", "organizer-id");

  assert.equal((await open()).conversation.id, "history-id");
  assert.equal((await open()).conversation.id, "history-id"); // private cached history
  count = 0;
  assert.equal((await open()).conversation.id, "history-id"); // bootstrap discovers history
  count = 2;
  saved = { ...current, organizerSlug: "wrong" };
  await open();
  saved = { ...current, organizerId: "wrong" };
  await open();
  saved = null;
  await open();
  assert.deepEqual(calls, [
    "/v1/guest/conversation",
    "/v1/guest/conversations/history-id",
    "/v1/guest/conversations/history-id",
    "/v1/guest/conversation",
    "/v1/guest/conversations/history-id",
    "/v1/guest/conversation",
    "/v1/guest/conversations/history-id",
    "/v1/guest/conversation",
    "/v1/guest/conversations/history-id",
    "/v1/guest/conversation",
  ]);
  assert.equal(storage.get("clemora.guest.storefront:another"), "other-id");
});

test("resume-only guest access checks the server even with cached history", async (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => "cached-id", setItem: () => {} },
    },
  });
  t.after(() =>
    previousWindow
      ? Object.defineProperty(globalThis, "window", previousWindow)
      : Reflect.deleteProperty(globalThis, "window"),
  );
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, options?: RequestInit) => {
      calls++;
      assert.equal(
        new URL(String(url), "http://test").pathname,
        "/v1/guest/conversation",
      );
      assert.deepEqual(JSON.parse(String(options?.body)), {
        organizerSlug: "organizer",
        resumeOnly: true,
      });

      return Response.json({
        conversation: {
          id: "existing",
          organizerSlug: "organizer",
          organizerId: "id",
        },
        guest: { customerMessageCount: 1 },
      });
    },
  );
  assert.equal(
    (await openStorefrontGuestChat("organizer", undefined, true)).conversation
      .id,
    "existing",
  );
  assert.equal(calls, 1);
});
