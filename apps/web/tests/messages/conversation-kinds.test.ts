import assert from "node:assert/strict";
import test from "node:test";
import {
  createMyConversation,
  getMyConversation,
} from "../../src/lib/data/messages/conversations";
import {
  claimGuestChat,
  startGuestChat,
} from "../../src/lib/data/messages/guest";
import { openStorefrontGuestChat } from "../../src/lib/services/messages/guest-thread";

test("conversation entry points opt into the new kinds without changing legacy requests", async (t) => {
  const calls: { path: string; method?: string; body?: unknown }[] = [];

  const fetch: typeof globalThis.fetch = async (url, options) => {
    const { pathname, search } = new URL(String(url), "http://test");
    calls.push({
      path: pathname + search,
      method: options?.method,
      body: options?.body ? JSON.parse(String(options.body)) : undefined,
    });

    return Response.json({ conversationId: "claimed-id" });
  };

  t.mock.method(globalThis, "fetch", fetch);

  await getMyConversation();
  await getMyConversation("organizer");
  await getMyConversation("organizer", "storefront_direct");
  await startGuestChat();
  await startGuestChat("organizer");
  await startGuestChat("organizer", "storefront_direct");
  await createMyConversation();
  await createMyConversation("salikha");

  assert.equal((await claimGuestChat("guest-id")).conversationId, "claimed-id");
  assert.deepEqual(calls, [
    { path: "/v1/messages/conversation", method: "GET", body: undefined },
    {
      path: "/v1/messages/conversation?organizerSlug=organizer",
      method: "GET",
      body: undefined,
    },
    {
      path: "/v1/messages/conversation?organizerSlug=organizer&kind=storefront_direct",
      method: "GET",
      body: undefined,
    },
    { path: "/v1/guest/conversation", method: "POST", body: {} },
    {
      path: "/v1/guest/conversation",
      method: "POST",
      body: { organizerSlug: "organizer" },
    },
    {
      path: "/v1/guest/conversation",
      method: "POST",
      body: { kind: "storefront_direct", organizerSlug: "organizer" },
    },
    { path: "/v1/messages/conversations", method: "POST", body: {} },
    {
      path: "/v1/messages/conversations",
      method: "POST",
      body: { kind: "salikha" },
    },
    {
      path: "/v1/guest/conversations/guest-id/claim",
      method: "POST",
      body: {},
    },
  ]);
});

test("guest resume uses the storefront scope and bootstraps after a stale or mismatched thread", async (t) => {
  const storage = new Map([
    ["clemora.guest.legacy:organizer", "legacy-id"],
    ["clemora.guest.storefront_direct:another", "other-id"],
  ]);
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  });
  t.after(() => {
    if (previousWindow)
      Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const calls: string[] = [];
  const current = {
    id: "direct-id",
    kind: "storefront_direct",
    organizerSlug: "organizer",
  };
  let saved: typeof current | null = current;

  const fetch: typeof globalThis.fetch = async (url, options) => {
    calls.push(new URL(String(url), "http://test").pathname);

    if (options?.method === "GET")
      return saved
        ? Response.json({ conversation: saved })
        : Response.json({ error: "Expired" }, { status: 410 });

    assert.deepEqual(JSON.parse(String(options?.body)), {
      kind: "storefront_direct",
      organizerSlug: "organizer",
    });

    return Response.json({ conversation: current });
  };

  t.mock.method(globalThis, "fetch", fetch);

  assert.equal(
    (await openStorefrontGuestChat("organizer")).conversation.id,
    current.id,
  );
  assert.equal(
    (await openStorefrontGuestChat("organizer")).conversation.id,
    current.id,
  );

  saved = { ...current, id: "legacy-id", kind: "legacy" };
  assert.equal(
    (await openStorefrontGuestChat("organizer")).conversation.id,
    current.id,
  );

  saved = null;
  assert.equal(
    (await openStorefrontGuestChat("organizer")).conversation.id,
    current.id,
  );
  assert.deepEqual(calls, [
    "/v1/guest/conversation",
    "/v1/guest/conversations/direct-id",
    "/v1/guest/conversations/direct-id",
    "/v1/guest/conversation",
    "/v1/guest/conversations/direct-id",
    "/v1/guest/conversation",
  ]);
  assert.equal(storage.get("clemora.guest.legacy:organizer"), "legacy-id");
  assert.equal(
    storage.get("clemora.guest.storefront_direct:another"),
    "other-id",
  );
});
