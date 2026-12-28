import assert from "node:assert/strict";
import test from "node:test";
import {
  createMyConversation,
  createMyStorefrontConversation,
  getMyConversation,
} from "../../src/lib/data/messages/conversations";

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
  await createMyConversation();
  await createMyStorefrontConversation("organizer");
  assert.deepEqual(calls, [
    { path: "/v1/messages/conversation", method: "GET", body: undefined },
    {
      path: "/v1/messages/conversation?organizerSlug=organizer",
      method: "GET",
      body: undefined,
    },
    { path: "/v1/messages/conversations", method: "POST", body: {} },
    {
      path: "/v1/messages/conversations",
      method: "POST",
      body: { organizerSlug: "organizer" },
    },
  ]);
});
