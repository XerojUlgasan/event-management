import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());

async function counts() {
  const { rows } = await f.pool.query(`select
    (select count(*)::int from conversations) conversations,
    (select count(*)::int from guest_chat_identities) identities,
    (select count(*)::int from messages) messages,
    (select count(*)::int from message_images) images,
    (select count(*)::int from notifications) notifications,
    (select count(*)::int from ai_tool_calls) tools`);

  return rows[0];
}

async function read(response: Response, status: number) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));

  return body;
}

test("expired storefront resumes started chats, refuses new business, and recovers", async () => {
  const started = await f.session("started");
  const empty = await f.session("empty");
  const other = await f.session("other");
  const owner = await f.session("owner", "customer", {
    id: f.alphaId,
    role: "owner",
  });
  const betaOwner = await f.session("beta-owner", "customer", {
    id: f.betaId,
    role: "owner",
  });

  const open = (cookie: string, slug = "alpha") =>
    f.request(`/messages/conversation?organizerSlug=${slug}`, { cookie });

  const first = await read(await open(started.cookie), 200);
  const blank = await read(await open(empty.cookie), 200);
  const id = first.conversation.id as string;
  const blankId = blank.conversation.id as string;
  const guest = await f.request("/guest/conversation", {
    body: { organizerSlug: "alpha" },
  });
  const guestBody = await read(guest, 200);
  const guestCookie = guest.headers.get("set-cookie")!.split(";")[0]!;
  const guestId = guestBody.conversation.id as string;
  const guestEmpty = await f.request("/guest/conversation", {
    body: { organizerSlug: "alpha" },
  });
  const guestEmptyBody = await read(guestEmpty, 200);
  const guestEmptyCookie = guestEmpty.headers.get("set-cookie")!.split(";")[0]!;
  const guestEmptyId = guestEmptyBody.conversation.id as string;
  await f.pool.query(
    "update conversations set ai_enabled=false where id = any($1::uuid[])",
    [[id, blankId, guestId, guestEmptyId]],
  );
  const requestId = randomUUID();

  const send = (cookie: string, conversationId: string, rid: string) =>
    f.request("/messages/conversation/messages", {
      cookie,
      body: { conversationId, requestId: rid, body: "Hello" },
    });

  await read(await send(started.cookie, id, requestId), 201);
  const guestRequestId = randomUUID();

  const guestSend = (cookie: string, conversationId: string, rid: string) =>
    f.request(`/guest/conversations/${conversationId}/messages`, {
      cookie,
      body: { requestId: rid, body: "Hello" },
    });

  await read(await guestSend(guestCookie, guestId, guestRequestId), 201);
  await f.setExpiry(f.alphaId, "-1 second");
  const before = await counts();
  // Expired storefronts must look the same as ones that never existed.
  const notFound = await read(
    await f.request("/guest/conversation", {
      body: { organizerSlug: "never-existed" },
    }),
    404,
  );
  assert.deepEqual(await read(await open(empty.cookie), 404), notFound);
  assert.deepEqual(await read(await open(other.cookie), 404), notFound);
  assert.deepEqual(
    await read(
      await f.request("/messages/conversations", {
        cookie: started.cookie,
        body: { organizerSlug: "alpha" },
      }),
      404,
    ),
    notFound,
  );
  const noGuest = await f.request("/guest/conversation", {
    body: { organizerSlug: "alpha" },
  });
  assert.deepEqual(await read(noGuest, 404), notFound);
  assert.equal(noGuest.headers.get("set-cookie"), null);
  assert.deepEqual(
    await read(
      await f.request("/guest/conversation", {
        cookie: guestEmptyCookie,
        body: { organizerSlug: "alpha" },
      }),
      404,
    ),
    notFound,
  );
  assert.equal(
    (await read(await send(empty.cookie, blankId, randomUUID()), 409)).code,
    "storefront_closed",
  );
  assert.equal(
    (
      await read(
        await guestSend(guestEmptyCookie, guestEmptyId, randomUUID()),
        409,
      )
    ).code,
    "storefront_closed",
  );
  await read(
    await f.request(`/organizer-operations/conversations/${blankId}/messages`, {
      cookie: owner.cookie,
      headers: { "X-Organizer-Slug": "alpha" },
      body: { body: "Hello" },
    }),
    404,
  );
  await read(
    await f.request(`/organizer-operations/conversations/${id}/messages`, {
      cookie: betaOwner.cookie,
      headers: { "X-Organizer-Slug": "beta" },
      body: { body: "Hello" },
    }),
    404,
  );
  const { Image } = await import("imagescript");
  const png = await new Image(1, 1).fill(0xff0000ff).encodePNG();

  for (const [path, cookie, conversationId] of [
    ["/messages/conversation/messages", empty.cookie, blankId],
    [
      `/guest/conversations/${guestEmptyId}/messages`,
      guestEmptyCookie,
      undefined,
    ],
  ] as const) {
    const form = new FormData();
    form.set("body", "Image");
    form.set("requestId", randomUUID());

    if (conversationId) form.set("conversationId", conversationId);

    form.append(
      "images",
      new File([new Uint8Array(png)], "photo.png", { type: "image/png" }),
    );
    const response = await f.app.request(`/v1${path}`, {
      method: "POST",
      headers: { cookie },
      body: form,
    });
    assert.equal((await read(response, 409)).code, "storefront_closed");
  }

  assert.deepEqual(await counts(), before);
  assert.equal(
    (await read(await open(started.cookie), 200)).conversation.id,
    id,
  );
  const resumedGuest = await f.request("/guest/conversation", {
    cookie: guestCookie,
    body: { organizerSlug: "alpha" },
  });
  assert.equal((await read(resumedGuest, 200)).conversation.id, guestId);
  assert.equal(resumedGuest.headers.get("set-cookie"), null);
  await read(await send(started.cookie, id, requestId), 201);
  await read(await guestSend(guestCookie, guestId, guestRequestId), 201);
  await read(await send(started.cookie, id, randomUUID()), 201);
  await read(
    await f.request(`/organizer-operations/conversations/${id}/messages`, {
      cookie: owner.cookie,
      headers: { "X-Organizer-Slug": "alpha" },
      body: { body: "We can continue" },
    }),
    201,
  );
  await read(await guestSend(guestCookie, guestId, randomUUID()), 201);
  await read(await open(other.cookie, "beta"), 200);
  await f.setExpiry(f.alphaId, "1 month");
  await read(await send(empty.cookie, blankId, randomUUID()), 201);
  await read(
    await guestSend(guestEmptyCookie, guestEmptyId, randomUUID()),
    201,
  );
});
