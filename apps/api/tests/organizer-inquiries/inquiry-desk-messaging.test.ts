import {
  insertPackageFixture,
  insertServiceFixture,
  revisePackageFixture,
  insertVenueFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { organizerConversationInboxSchema } from "@event-management/contracts/inquiry-desk";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import { jwtVerify } from "jose";
import { sql } from "kysely";
import { hashSessionToken } from "../../src/utils/session.js";
import { r2Fixture } from "../helpers/r2-fixture.js";
import { setTestConfig } from "../helpers/set-test-config.js";
import {
  registerInquiryFixture,
  alphaId,
  betaId,
  realtimeTestKey,
  pool,
  app,
  db,
  buyer,
  stranger,
  catalogCustomer,
  alphaAdmin,
  betaAdmin,
  systemAdmin,
  memberSystemAdmin,
  alphaPackageId,
  betaPackageId,
  alphaServiceId,
  session,
  request,
  submission,
  sendInquiryQuotation,
  changeDayWorkflow,
  eventDayPlan,
  inquiryCaller,
  desk,
  expectDeskResponse,
} from "../helpers/organizer-inquiries.js";

async function submitDeskInquiry(
  organizerId = alphaId,
  customer = buyer,
  day?: Record<string, unknown>,
) {
  return expectDeskResponse(
    request(`/organizers/${organizerId}/inquiries`, customer, {
      ...submission(),
      notes: "Inquiry desk test",
      requestedDays: [
        day ?? {
          date: "2099-07-08",
          guestCount: 55,
          packageId: organizerId === alphaId ? alphaPackageId : betaPackageId,
        },
      ],
    }),
    201,
  ) as Promise<{ inquiryId: string; conversationId: string }>;
}

// The inbox attention pagination test needs a second new inquiry.
registerInquiryFixture(async () => {
  const customer = await session("Desk-pagination-fixture");
  await submitDeskInquiry(alphaId, customer);
});

async function readChatResponse(
  pending: Response | Promise<Response>,
  status = 200,
) {
  const response = await pending;
  assert.equal(response.status, status, await response.clone().text());

  return response.json();
}

function organizerChat(
  path: string,
  cookie: string,
  organizerId = alphaId,
  body?: unknown,
) {
  const headers = new Headers({ cookie, "X-Organizer-Id": organizerId });

  if (body) headers.set("content-type", "application/json");

  return app.request(`/v1/organizer-operations${path}`, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function organizerInbox(cookie: string, organizerId = alphaId) {
  return organizerConversationInboxSchema.parse(
    await readChatResponse(
      organizerChat("/conversation-inbox?limit=50", cookie, organizerId),
    ),
  ).items;
}

async function assertRealtimeAccess(
  cookie: string,
  conversationId: string,
  allowed: boolean,
) {
  const {
    rows: [session],
  } = await pool.query(
    "select id, user_id from sessions where token_hash = $1",
    [hashSessionToken(cookie.slice("em_session=".length))],
  );
  const claims = {
    role: "authenticated",
    sub: session.user_id,
    clemora_scope: "conversation_messages",
    clemora_session_id: session.id,
    conversation_id: conversationId,
  };
  const result = await readChatResponse(
    request("/auth/realtime-token", cookie, { conversationId }),
    allowed ? 200 : 404,
  );

  if (allowed) {
    const { payload } = await jwtVerify(
      result.token,
      new TextEncoder().encode(realtimeTestKey),
      { algorithms: ["HS256"], audience: "authenticated" },
    );
    assert.deepEqual(
      Object.fromEntries(Object.keys(claims).map((key) => [key, payload[key]])),
      claims,
    );
  }

  const policy = await db.transaction().execute(async (trx) => {
    await sql`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`.execute(
      trx,
    );

    return sql<{ allowed: boolean }>`
      select clemora_realtime_access.can_receive_conversation(${`conversation:${conversationId}`}) as allowed
    `.execute(trx);
  });

  assert.equal(policy.rows[0]?.allowed, allowed);
}

test("inbox attention follows the last observed customer message across staff routes and retries", async () => {
  await pool.query(
    "update organizers set slug = 'alpha', published_at = now() where id = $1",
    [alphaId],
  );
  await pool.query("update packages set archived_at = null where id = $1", [
    alphaPackageId,
  ]);
  const { inquiryId, conversationId } = await submitDeskInquiry();
  const path = `/inquiries/${inquiryId}`;
  const send = `/conversations/${conversationId}/messages`;

  const attention = async () =>
    (await expectDeskResponse(desk(path))).attention;

  const initial = await attention();
  assert.equal(initial.isNew, true);
  assert.equal(initial.needsReply, true);
  assert.ok(initial.lastCustomerMessageId);
  assert.equal((await desk(path, undefined, betaId, betaAdmin)).status, 404);
  assert.equal((await desk(path, undefined, alphaId, stranger)).status, 403);
  await expectDeskResponse(desk(`/conversations/${conversationId}`));
  assert.deepEqual(
    await attention(),
    initial,
    "reading the thread must not change attention",
  );

  const page = await expectDeskResponse(desk("/inquiries?filter=new&limit=1"));
  assert.equal(page.bookingRequests[0].id, inquiryId);
  assert.equal(page.bookingRequests[0].attention.isNew, true);
  assert.ok(page.counts.all_open >= page.counts.needs_reply);
  assert.ok(page.counts.needs_reply >= page.counts.new);
  assert.deepEqual(Object.keys(page.counts).sort(), [
    "all_open",
    "follow_up_due",
    "history",
    "needs_reply",
    "new",
    "waiting",
  ]);
  assert.ok(page.nextCursor);
  const pageTwo = await expectDeskResponse(
    desk(`/inquiries?filter=new&limit=1&cursor=${page.nextCursor}`),
  );
  assert.notEqual(pageTwo.bookingRequests[0].id, inquiryId);
  assert.deepEqual(pageTwo.counts, page.counts);
  await expectDeskResponse(
    desk(`/inquiries?filter=history&cursor=${page.nextCursor}`),
    400,
  );

  const actor = (
    await pool.query(
      "select id from users where email = 'Alpha-admin@example.test'",
    )
  ).rows[0].id;
  const { postInquiryMilestone } =
    await import("../../src/data/messages/post-inquiry-milestone.js");
  await db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("booking_requests")
      .where("id", "=", inquiryId)
      .select("id")
      .forUpdate()
      .executeTakeFirstOrThrow();
    await postInquiryMilestone(trx, {
      organizerId: alphaId,
      bookingId: inquiryId,
      actorId: actor,
      kind: "consultation_scheduled",
      body: "Consultation scheduled",
    });
  });
  assert.deepEqual(await attention(), {
    ...initial,
    latestMessage: "Consultation scheduled",
  });
  const updatedThread = await expectDeskResponse(
    desk(`/conversations/${conversationId}`),
  );
  assert.equal(updatedThread.messages.at(-1).inquiryMilestone, true);
  assert.equal(updatedThread.messages.at(-1).body, "Consultation scheduled");

  const question = {
    requestId: randomUUID(),
    body: "What guest count should we plan for?",
    answeredCustomerMessageId: initial.lastCustomerMessageId,
    waitForReply: true,
  };
  const replies = await Promise.all([
    desk(send, question),
    desk(send, question),
  ]);

  for (const reply of replies)
    assert.equal(reply.status, 201, await reply.clone().text());

  const sentQuestion = await replies[0]!.json();
  assert.equal(sentQuestion.message.inquiryMilestone, undefined);
  assert.deepEqual(sentQuestion, await replies[1]!.json());
  assert.equal((await attention()).waitingMessageId, question.requestId);
  assert.equal((await attention()).needsReply, false);
  const brochure = {
    requestId: randomUUID(),
    body: "Here is more about the venue.",
  };
  const legacyReply = `/organizer-workspaces/alpha/conversations/${conversationId}/messages`;
  await expectDeskResponse(request(legacyReply, alphaAdmin, brochure), 201);
  assert.equal((await attention()).waitingMessageId, question.requestId);
  await expectDeskResponse(
    desk(send, { ...question, waitForReply: false }),
    409,
  );

  const replacement = {
    ...question,
    requestId: randomUUID(),
    body: "Can you confirm that count?",
  };
  await expectDeskResponse(request(legacyReply, alphaAdmin, replacement), 201);
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: question.requestId }),
    409,
  );
  assert.equal((await attention()).waitingMessageId, replacement.requestId);
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: replacement.requestId }),
    204,
  );
  await expectDeskResponse(
    desk(`${path}/clear-wait`, { waitingMessageId: replacement.requestId }),
    204,
  );
  assert.equal((await attention()).waitingMessageId, null);
  const noAttention = await expectDeskResponse(desk("/inquiries"));
  assert.ok(
    noAttention.bookingRequests.some(
      ({ id }: { id: string }) => id === inquiryId,
    ),
  );

  await expectDeskResponse(
    desk(send, { ...question, requestId: randomUUID() }),
    201,
  );
  await pool.query(
    "insert into inquiry_workflows (booking_request_id, organizer_id, follow_up_action, follow_up_due_on, follow_up_time_zone) values ($1, $2, 'Call venue', '2000-01-01', 'Asia/Manila')",
    [inquiryId, alphaId],
  );
  const due = await expectDeskResponse(desk("/inquiries?filter=follow_up_due"));
  assert.ok(
    due.bookingRequests.some(({ id }: { id: string }) => id === inquiryId),
  );
  assert.ok(due.counts.waiting > 0);
  const next = {
    conversationId,
    requestId: randomUUID(),
    body: "Seventy guests.",
  };
  await expectDeskResponse(
    request("/messages/conversation/messages", buyer, next),
    201,
  );
  await expectDeskResponse(desk(send, question), 201);
  await expectDeskResponse(
    desk(send, { ...question, requestId: randomUUID() }),
    201,
  );
  await expectDeskResponse(
    request(legacyReply, alphaAdmin, { ...question, requestId: randomUUID() }),
    201,
  );
  await expectDeskResponse(
    request(legacyReply, alphaAdmin, { ...brochure, requestId: randomUUID() }),
    201,
  );
  const stale = await attention();
  assert.equal(stale.lastCustomerMessageId, next.requestId);
  assert.equal(stale.needsReply, true);
  assert.equal(stale.isNew, false);
  assert.equal(stale.waitingMessageId, null);
  assert.equal(stale.followUpDue, true);
  assert.equal(stale.nextAction, "Call venue");
  const wrongAnchor = {
    ...question,
    requestId: randomUUID(),
    answeredCustomerMessageId: randomUUID(),
  };
  await expectDeskResponse(desk(send, wrongAnchor), 409);
  assert.equal(
    (
      await pool.query("select id from messages where id = $1", [
        wrongAnchor.requestId,
      ])
    ).rowCount,
    0,
  );

  await expectDeskResponse(
    request(legacyReply, alphaAdmin, {
      ...brochure,
      requestId: randomUUID(),
      answeredCustomerMessageId: next.requestId,
    }),
    201,
  );
  assert.equal((await attention()).needsReply, false);

  const history = await submitDeskInquiry();
  await pool.query(
    "update booking_requests set status = 'cancelled' where id = $1",
    [history.inquiryId],
  );
  assert.equal(
    (await expectDeskResponse(desk(`/inquiries/${history.inquiryId}`)))
      .attention.closed,
    true,
  );
  assert.ok(
    (
      await expectDeskResponse(desk("/inquiries?filter=history"))
    ).bookingRequests.some(
      ({ id }: { id: string }) => id === history.inquiryId,
    ),
  );
  const call = inquiryCaller(inquiryId, alphaId, alphaAdmin);
  const plan = inquiryWorkflowSchema.parse(await call("/workflow", 200));
  const day = plan.days[0]!;

  const {
    rows: [venue],
  } = await insertVenueFixture(db, {
    organizer_id: alphaId,
    name: "Attention venue",
    slug: "attention-venue",
    fixed_price_pesos: 1500,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: day.id,
    day: {
      ...eventDayPlan(day),
      // This package has no per-guest price, so keep to its included guests.
      guestCount: day.packageMaxGuests,
      venueId: venue.id,
      startsAt: `${day.date}T02:00:00Z`,
      endsAt: `${day.date}T05:00:00Z`,
    },
  });

  const quote = await sendInquiryQuotation(call, inquiryId);
  await expectDeskResponse(
    request(`/quotations/${quote.id}/response`, buyer, {
      action: "accepted",
      message: null,
    }),
  );
  await call("/confirmation", 200, {
    quotationId: quote.id,
  });
  await expectDeskResponse(
    request("/messages/conversation/messages", buyer, {
      ...next,
      requestId: randomUUID(),
    }),
    201,
  );
  const confirmed = await attention();
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.needsReply, false);
  assert.equal(confirmed.followUpDue, false);
});

test("catalog shares check tenant and publication, keep snapshots, and report withdrawal", async (t) => {
  const { inquiryId, conversationId } = await submitDeskInquiry(
    alphaId,
    catalogCustomer,
    {
      date: "2099-07-08",
      guestCount: 55,
      services: [{ serviceId: alphaServiceId }],
    },
  );
  const path = `/inquiries/${inquiryId}`;
  const send = `/conversations/${conversationId}/messages`;
  const { attention } = await expectDeskResponse(desk(path));

  const {
    rows: [draft],
  } = await insertPackageFixture(db, {
    organizer_id: alphaId,
    name: "Draft package",
    slug: "desk-draft",
    max_guests: 50,
    price: 10000,
    published_at: null,
    package_type: "custom",
    custom_for_booking_request_id: inquiryId,
  }).then((row) => ({ rows: [row] }));

  const {
    rows: [venue],
  } = await insertVenueFixture(db, {
    organizer_id: alphaId,
    name: "Hall",
    slug: "desk-hall",
    description: "A covered space",
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const {
    rows: [duplicate],
  } = await insertPackageFixture(db, {
    organizer_id: alphaId,
    name: "Garden Wedding Alternative",
    slug: "desk-garden-wedding",
    max_guests: 50,
    price: 10000,
  }).then((row) => ({ rows: [row] }));

  const { Image } = await import("imagescript");
  const bytes = Buffer.from(await new Image(1, 1).fill(0xff0000ff).encodePNG());
  const {
    rows: [photo],
  } = await pool.query(
    "insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size) values ($1, 'image', 'upload', 'catalog/inquiry-thumb.png', 'image/png', $2) returning id",
    [alphaId, bytes.length],
  );

  const {
    rows: [service],
  } = await insertServiceFixture(db, {
    organizer_id: alphaId,
    name: "Desk Styling",
    slug: "desk-styling",
    description: "Styling reference",
    base_price_minor: 100000,
    archived_at: new Date(),
    thumbnail_media_id: photo.id,
  }).then((row) => ({ rows: [row] }));

  const mediaPath = `/catalog-media/${photo.id}`;
  const servicePicker = `${path}/catalog?kind=service&q=Desk%20Styling`;
  assert.deepEqual((await expectDeskResponse(desk(servicePicker))).items, []);
  await expectDeskResponse(request(mediaPath), 404);
  await pool.query("update services set archived_at = null where id = $1", [
    service.id,
  ]);
  const servicePreview = (await expectDeskResponse(desk(servicePicker)))
    .items[0];
  assert.equal(servicePreview.photoUrl, "/v1" + mediaPath);
  assert.equal(servicePreview.summary, "Styling reference");

  setTestConfig(r2Fixture);

  const reads = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL) => {
      assert.ok(input instanceof Request);
      assert.equal(input.method, "GET");
      assert.equal(
        input.url,
        `${r2Fixture.S3_API_URL}/test/catalog/inquiry-thumb.png`,
      );

      return new Response(bytes);
    },
  );

  const previewPhoto = await app.request(servicePreview.photoUrl);
  assert.equal(previewPhoto.status, 200);
  assert.deepEqual(Buffer.from(await previewPhoto.arrayBuffer()), bytes);

  const url = `${path}/catalog?kind=package&q=Garden%20Wedding&limit=1`;
  const page1 = await expectDeskResponse(desk(url));
  const page2 = await expectDeskResponse(
    desk(url + `&cursor=${page1.nextCursor}`),
  );
  assert.deepEqual(
    new Set(
      [...page1.items, ...page2.items].map(({ id }: { id: string }) => id),
    ),
    new Set([alphaPackageId, duplicate.id]),
  );
  assert.equal(page2.nextCursor, null);
  assert.equal(
    page1.items[0].organizerName,
    (await expectDeskResponse(desk(path))).bookingRequest.organizerName,
  );
  await expectDeskResponse(
    desk(`${path}/catalog?kind=service&cursor=${page1.nextCursor}`),
    400,
  );
  await expectDeskResponse(desk(url, undefined, betaId, betaAdmin), 404);
  assert.deepEqual(
    (await expectDeskResponse(desk(`${path}/catalog?kind=package&q=Draft`)))
      .items,
    [],
  );
  assert.deepEqual(
    (
      await expectDeskResponse(desk(`${path}/catalog?kind=venue&q=covered`))
    ).items.map(({ id }: { id: string }) => id),
    [venue.id],
  );

  const reply = {
    requestId: randomUUID(),
    answeredCustomerMessageId: attention.lastCustomerMessageId,
    catalogItem: { kind: "package", id: betaPackageId },
    waitForReply: true,
  };
  await expectDeskResponse(desk(send, reply), 409);
  await expectDeskResponse(
    desk(send, { ...reply, catalogItem: { kind: "package", id: draft.id } }),
    409,
  );
  assert.deepEqual((await expectDeskResponse(desk(path))).attention, attention);
  const sameName = await expectDeskResponse(
    desk(send, {
      ...reply,
      requestId: randomUUID(),
      waitForReply: false,
      catalogItem: { kind: "package", id: alphaPackageId },
    }),
    201,
  );
  assert.equal(sameName.message.sharedCatalog.name, "Garden Wedding");
  assert.equal(sameName.message.sharedCatalog.id, alphaPackageId);
  assert.equal(
    sameName.message.sharedCatalog.url,
    "/o/alpha/packages/celebration",
  );
  assert.equal(
    (
      await expectDeskResponse(
        request("/organizers/alpha/catalog/packages/celebration"),
      )
    ).id,
    alphaPackageId,
  );

  const accepted = {
    ...reply,
    catalogItem: { kind: "package", id: duplicate.id },
  };
  const packageMessage = (await expectDeskResponse(desk(send, accepted), 201))
    .message;
  assert.equal(packageMessage.sharedCatalog.name, "Garden Wedding Alternative");
  assert.equal(packageMessage.sharedCatalog.withdrawn, false);
  assert.equal(
    packageMessage.sharedCatalog.url,
    "/o/alpha/packages/desk-garden-wedding",
  );
  assert.equal(
    (await expectDeskResponse(desk(path))).attention.waitingMessageId,
    reply.requestId,
  );
  await expectDeskResponse(
    desk(send, {
      ...accepted,
      catalogItem: { kind: "package", id: alphaPackageId },
    }),
    409,
  );

  const serviceMessageId = randomUUID();

  for (const [kind, id, slug] of [
    ["service", service.id, "desk-styling"],
    ["venue", venue.id, "desk-hall"],
  ]) {
    const sent = await expectDeskResponse(
      desk(send, {
        ...accepted,
        requestId: kind === "service" ? serviceMessageId : randomUUID(),
        waitForReply: false,
        catalogItem: { kind, id },
        body: "Another option",
      }),
      201,
    );
    assert.equal(sent.message.sharedCatalog.kind, kind);
    assert.equal(sent.message.sharedCatalog.url, `/o/alpha/${kind}s/${slug}`);

    assert.equal(
      (
        await expectDeskResponse(
          request(`/organizers/alpha/catalog/${kind}s/${slug}`),
        )
      ).id,
      id,
    );

    if (kind === "service")
      assert.deepEqual(sent.message.sharedCatalog, {
        ...servicePreview,
        photoUrl: `${servicePreview.photoUrl}/messages/${serviceMessageId}`,
        url: "/o/alpha/services/desk-styling",
        withdrawn: false,
      });
  }

  await revisePackageFixture(db, duplicate.id, {
    name: "New name",
    archived_at: new Date(),
  });
  const retry = (await expectDeskResponse(desk(send, accepted), 201)).message;
  assert.deepEqual(retry.sharedCatalog, {
    ...packageMessage.sharedCatalog,
    url: null,
    withdrawn: true,
  });
  const customerPath = `/messages/conversations/${conversationId}`;
  // Historical snapshots contain only the picker fields. Resolve their current
  // destination without rewriting the snapshot or switching its original image.
  assert.deepEqual(
    (
      await pool.query("select shared_catalog from messages where id = $1", [
        serviceMessageId,
      ])
    ).rows[0].shared_catalog,
    servicePreview,
  );
  await pool.query(
    "update services set slug = 'renamed-styling', thumbnail_media_id = null where id = $1",
    [service.id],
  );
  const live = await expectDeskResponse(request(customerPath, catalogCustomer));

  const activeCard = live.messages.find(
    (m: { id: string }) => m.id === serviceMessageId,
  ).sharedCatalog;

  assert.equal(activeCard.url, "/o/alpha/services/renamed-styling");
  assert.equal(activeCard.withdrawn, false);

  await pool.query("update services set archived_at = now() where id = $1", [
    service.id,
  ]);
  const { cleanupCatalogMediaService } =
    await import("../../src/services/catalog-media/cleanup-catalog-media.js");
  await cleanupCatalogMediaService(db, [photo.id]);
  await expectDeskResponse(request(mediaPath), 404);
  await expectDeskResponse(request(mediaPath, catalogCustomer), 404);
  const thread = await expectDeskResponse(
    request(customerPath, catalogCustomer),
  );
  assert.equal(
    thread.messages.filter(
      (message: { id: string }) => message.id === reply.requestId,
    ).length,
    1,
  );
  assert.deepEqual(
    thread.messages.find(
      (message: { id: string }) => message.id === reply.requestId,
    ).sharedCatalog,
    retry.sharedCatalog,
  );

  const withdrawn = thread.messages.find(
    (m: { id: string }) => m.id === serviceMessageId,
  ).sharedCatalog;

  assert.deepEqual(withdrawn, { ...activeCard, withdrawn: true, url: null });

  for (const cookie of [catalogCustomer, alphaAdmin]) {
    const photo = await app.request(withdrawn.photoUrl, {
      headers: { cookie },
    });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get("Content-Type"), "image/png");
    assert.equal(photo.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), bytes);
  }

  const allowedReads = reads.mock.callCount();
  assert.equal(allowedReads, 3);
  await submitDeskInquiry(alphaId, stranger);

  for (const cookie of [undefined, stranger, betaAdmin, systemAdmin]) {
    assert.equal(
      (
        await app.request(withdrawn.photoUrl, {
          headers: cookie ? { cookie } : {},
        })
      ).status,
      404,
    );
  }

  assert.equal(
    (
      await app.request(
        `${servicePreview.photoUrl}/messages/${reply.requestId}`,
        { headers: { cookie: catalogCustomer } },
      )
    ).status,
    404,
  );
  assert.equal(reads.mock.callCount(), allowedReads);
  await expectDeskResponse(request(customerPath, stranger), 404);
  assert.equal(
    (await expectDeskResponse(desk(path))).bookingRequest.eventDays[0]
      .packageId,
    null,
  );
});

test("photo-only customer reply reopens a closed inquiry and stays private", async () => {
  const { inquiryId, conversationId } = await submitDeskInquiry(betaId);
  const path = `/inquiries/${inquiryId}`;

  const detail = () =>
    expectDeskResponse(desk(path, undefined, betaId, betaAdmin));

  const initial = (await detail()).attention;
  const question = {
    requestId: randomUUID(),
    body: "Do you have a reference photo?",
    answeredCustomerMessageId: initial.lastCustomerMessageId,
    waitForReply: true,
  };
  await expectDeskResponse(
    desk(
      `/conversations/${conversationId}/messages`,
      question,
      betaId,
      betaAdmin,
    ),
    201,
  );
  await pool.query(
    "insert into inquiry_workflows (booking_request_id, organizer_id, closed_at, follow_up_action, follow_up_due_on, follow_up_time_zone) values ($1, $2, now(), 'Call venue', '2000-01-01', 'Asia/Manila')",
    [inquiryId, betaId],
  );
  assert.equal((await detail()).attention.closed, true);

  setTestConfig(r2Fixture);

  const fetch = globalThis.fetch;
  const objects = new Map<string, ArrayBuffer>();
  let storageUnavailable = true;
  globalThis.fetch = async (input) => {
    assert.ok(input instanceof Request);
    assert.equal(new URL(input.url).origin, r2Fixture.S3_API_URL);
    const key = new URL(input.url).pathname;

    if (input.method === "PUT") {
      if (storageUnavailable) return new Response(null, { status: 503 });

      objects.set(key, await input.arrayBuffer());

      return new Response(null, { status: 200 });
    }

    if (input.method === "DELETE") {
      objects.delete(key);

      return new Response(null, { status: 204 });
    }

    return new Response(objects.get(key), {
      status: objects.has(key) ? 200 : 404,
    });
  };

  try {
    const { Image } = await import("imagescript");
    const bytes = Buffer.from(
      await new Image(1, 1).fill(0x0000ffff).encodePNG(),
    );
    const messageId = randomUUID();

    const send = (cookie: string, payload = bytes) => {
      const data = new FormData();
      data.append("conversationId", conversationId);
      data.append("requestId", messageId);
      data.append(
        "images",
        new File([payload], "reference.png", { type: "image/png" }),
      );

      return app.request("/v1/messages/conversation/messages", {
        method: "POST",
        headers: { cookie },
        body: data,
      });
    };

    await expectDeskResponse(send(stranger), 404);
    assert.equal((await send(buyer)).status, 502);
    assert.equal((await detail()).attention.closed, true);
    assert.equal(objects.size, 0);
    storageUnavailable = false;
    assert.equal((await send(buyer, bytes.subarray(0, 12))).status, 400);
    const result = await expectDeskResponse(send(buyer), 201);
    assert.equal(result.message.body, "");
    const imageUrl = result.message.images[0].url;

    const image = (cookie?: string) =>
      app.request(imageUrl, { headers: cookie ? { cookie } : {} });

    for (const cookie of [buyer, betaAdmin]) {
      const allowed = await image(cookie);
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("Cache-Control"), "private, no-store");
      assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), bytes);
    }

    for (const cookie of [undefined, alphaAdmin, stranger])
      assert.equal((await image(cookie)).status, 404);

    const {
      rows: [member],
    } = await pool.query(
      "insert into organizer_memberships (organizer_id, user_id, role) select $1, id, 'customer' from users where email = 'Stranger@example.test' returning user_id",
      [betaId],
    );

    try {
      assert.equal((await image(stranger)).status, 200);
    } finally {
      await pool.query(
        "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
        [betaId, member.user_id],
      );
    }

    const reopened = (await detail()).attention;
    assert.equal(reopened.closed, false);
    assert.equal(reopened.isNew, false);
    assert.equal(reopened.needsReply, true);
    assert.equal(reopened.waitingMessageId, null);
    assert.equal(reopened.lastCustomerMessageId, messageId);
    assert.equal(reopened.latestMessage, "Photo");
    assert.equal(reopened.followUpDue, true);
    assert.equal(reopened.nextAction, "Call venue");
    const saved = await pool.query(
      "select closed_at, follow_up_time_zone from inquiry_workflows where booking_request_id = $1",
      [inquiryId],
    );
    assert.deepEqual(saved.rows, [
      { closed_at: null, follow_up_time_zone: "Asia/Manila" },
    ]);

    await pool.query(
      "update inquiry_workflows set closed_at = now() where booking_request_id = $1",
      [inquiryId],
    );
    assert.equal(
      (await expectDeskResponse(send(buyer), 201)).message.id,
      messageId,
    );
    assert.equal((await detail()).attention.closed, true);
    assert.equal(objects.size, 1);
  } finally {
    globalThis.fetch = fetch;
  }
});

test("signed-in storefront chats resume per customer and organizer and open the manager inbox on the first committed message", async () => {
  const customer = await session("Direct-chat-customer");
  const inquiryMember = await session(
    "Direct-chat-inquiry-member",
    "customer",
    {
      id: alphaId,
      role: "customer",
    },
  );
  const directPath = "/messages/conversation?organizerSlug=alpha";
  const [direct, resumed, otherOrganizer, otherCustomer] = await Promise.all([
    readChatResponse(request(directPath, customer)),
    readChatResponse(request(directPath, customer)),
    readChatResponse(
      request("/messages/conversation?organizerSlug=beta", customer),
    ),
    readChatResponse(request(directPath, inquiryMember)),
  ]);
  const { id, organizerId } = direct.conversation;
  assert.equal(organizerId, alphaId);
  assert.deepEqual(direct.messages, []);
  assert.equal(resumed.conversation.id, id);
  assert.notEqual(id, otherOrganizer.conversation.id);
  assert.notEqual(id, otherCustomer.conversation.id);

  const threadPath = `/conversations/${id}`;
  const reply = { requestId: randomUUID(), body: "Hello from Alpha Events" };
  const send = {
    requestId: randomUUID(),
    conversationId: id,
    body: "Can we discuss a storefront booking?",
  };

  const assertHidden = async () => {
    for (const manager of [alphaAdmin, memberSystemAdmin]) {
      assert.equal(
        (await organizerInbox(manager)).some(
          (item) => item.conversationId === id,
        ),
        false,
      );
      await readChatResponse(organizerChat(threadPath, manager), 404);
      await readChatResponse(
        organizerChat(threadPath + "/messages", manager, alphaId, reply),
        404,
      );
    }
  };

  await assertHidden();
  await assertRealtimeAccess(alphaAdmin, id, false);

  await pool.query(`
    alter table messages add constraint reject_first_storefront_message
    check (body <> 'Can we discuss a storefront booking?') not valid
  `);

  try {
    await readChatResponse(
      request("/messages/conversation/messages", customer, send),
      500,
    );
    await assertHidden();
  } finally {
    await pool.query(
      "alter table messages drop constraint reject_first_storefront_message",
    );
  }

  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, send),
    201,
  );

  for (const manager of [alphaAdmin, memberSystemAdmin]) {
    const entry = (await organizerInbox(manager)).find(
      (item) => item.conversationId === id,
    );

    assert.equal(entry?.lastMessageId, sent.message.id);
    assert.equal(entry?.inquiryId, null);
    const thread = await readChatResponse(organizerChat(threadPath, manager));
    assert.equal(thread.conversation.organizerId, alphaId);
    assert.equal(thread.messages[0].body, send.body);
  }

  for (const [excluded, workspace] of [
    [betaAdmin, betaId],
    [inquiryMember, alphaId],
  ]) {
    assert.equal(
      (await organizerInbox(excluded, workspace)).some(
        (item) => item.conversationId === id,
      ),
      false,
    );
    await readChatResponse(organizerChat(threadPath, excluded, workspace), 404);
    await readChatResponse(
      organizerChat(threadPath + "/messages", excluded, workspace, reply),
      404,
    );
    await assertRealtimeAccess(excluded, id, false);
  }

  await readChatResponse(
    request(`/messages/conversations/${id}`, stranger),
    404,
  );
  await readChatResponse(
    request("/messages/conversation/messages", stranger, {
      ...send,
      requestId: randomUUID(),
    }),
    404,
  );
  await assertRealtimeAccess(alphaAdmin, id, true);

  const image = await db
    .insertInto("message_images")
    .values({
      message_id: sent.message.id,
      position: 0,
      storage_key: `message-images/${randomUUID()}.png`,
      mime_type: "image/png",
      byte_size: 3,
      content_hash: "a".repeat(64),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const imagePath = `/message-images/${image.id}`;
  const fetch = globalThis.fetch;
  setTestConfig(r2Fixture);
  globalThis.fetch = async (input) => {
    assert.ok(input instanceof Request);
    assert.equal(new URL(input.url).origin, r2Fixture.S3_API_URL);

    return new Response(new Uint8Array([1, 2, 3]));
  };

  try {
    for (const allowed of [customer, alphaAdmin, memberSystemAdmin]) {
      const response = await request(imagePath, allowed);
      assert.equal(response.status, 200);
      assert.deepEqual(
        new Uint8Array(await response.arrayBuffer()),
        new Uint8Array([1, 2, 3]),
      );
    }

    for (const excluded of [undefined, stranger, inquiryMember, betaAdmin])
      assert.equal((await request(imagePath, excluded)).status, 404);

    const { Image } = await import("imagescript");
    const photo = Buffer.from(
      await new Image(1, 1).fill(0x0000ffff).encodePNG(),
    );
    const form = new FormData();
    form.append("conversationId", otherOrganizer.conversation.id);
    form.append(
      "images",
      new File([photo], "reference.png", { type: "image/png" }),
    );
    await readChatResponse(
      app.request("/v1/messages/conversation/messages", {
        method: "POST",
        headers: { cookie: customer },
        body: form,
      }),
      201,
    );
    assert.ok(
      (await organizerInbox(betaAdmin, betaId)).some(
        (item) => item.conversationId === otherOrganizer.conversation.id,
      ),
    );
  } finally {
    globalThis.fetch = fetch;
  }

  const response = await readChatResponse(
    organizerChat(threadPath + "/messages", alphaAdmin, alphaId, reply),
    201,
  );
  const reread = await readChatResponse(request(directPath, customer));
  assert.equal(reread.messages.at(-1).id, response.message.id);
  assert.equal(reread.messages.at(-1).body, reply.body);
});

test("customers can start a fresh chat with a published storefront", async () => {
  const customer = await session("Fresh-storefront-chat-customer");
  const path = "/messages/conversations";
  const resumePath = "/messages/conversation?organizerSlug=alpha";
  const defaultPath = "/messages/storefront-default-conversation";
  const alphaDefault = defaultPath + "?organizerSlug=alpha";
  const input = { organizerSlug: "alpha" };

  await readChatResponse(request(alphaDefault, ""), 401);
  await readChatResponse(request(defaultPath, customer), 400);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: null,
  });
  assert.deepEqual(
    (await readChatResponse(request(path, customer))).conversations,
    [],
  );

  await readChatResponse(request(path, customer, { organizerSlug: "" }), 400);
  await readChatResponse(
    request(path, customer, { ...input, organizerSlug: "missing-storefront" }),
    404,
  );

  const original = await readChatResponse(request(path, customer, input), 201);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: original.conversation.id,
  });
  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, {
      conversationId: original.conversation.id,
      requestId: randomUUID(),
      body: "Keep this message in the original chat",
    }),
    201,
  );
  const fresh = await readChatResponse(request(path, customer, input), 201);
  const { id } = fresh.conversation;

  assert.notEqual(id, original.conversation.id);
  assert.equal(fresh.conversation.customerId, original.conversation.customerId);
  assert.equal(fresh.conversation.organizerId, alphaId);
  assert.deepEqual(fresh.messages, []);
  const firstPage = await readChatResponse(
    request(path + "?limit=1", customer),
  );
  assert.equal(firstPage.conversations[0].id, id);
  assert(firstPage.nextCursor);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: original.conversation.id,
  });
  assert.deepEqual(
    await readChatResponse(
      request(defaultPath + "?organizerSlug=beta", customer),
    ),
    { conversationId: null },
  );
  const otherCustomer = await session("Other-default-storefront-chat-customer");
  assert.deepEqual(
    await readChatResponse(request(alphaDefault, otherCustomer)),
    {
      conversationId: null,
    },
  );

  await readChatResponse(
    organizerChat(`/conversations/${id}`, alphaAdmin),
    404,
  );

  const history = await readChatResponse(
    request(`${path}/${original.conversation.id}`, customer),
  );
  assert.equal(history.messages[0].id, sent.message.id);
  const resumed = await readChatResponse(request(resumePath, customer));
  assert.equal(resumed.conversation.id, original.conversation.id);
  assert.equal(resumed.messages[0].id, sent.message.id);

  await readChatResponse(
    request("/messages/conversation/messages", customer, {
      conversationId: id,
      requestId: randomUUID(),
      body: "This message belongs to the new chat",
    }),
    201,
  );
  await readChatResponse(organizerChat(`/conversations/${id}`, alphaAdmin));
  const latest = await readChatResponse(request(resumePath, customer));
  assert.equal(latest.conversation.id, id);
  assert.deepEqual(await readChatResponse(request(alphaDefault, customer)), {
    conversationId: id,
  });
  await readChatResponse(
    organizerChat(`/conversations/${id}`, betaAdmin, betaId),
    404,
  );
});

test("unscoped customer chat requests start or resume private SALIKHA threads", async () => {
  const customer = await session("Salikha-chat-customer");
  const [first, concurrent] = await Promise.all([
    readChatResponse(request("/messages/conversation", customer)),
    readChatResponse(request("/messages/conversation", customer)),
  ]);

  assert.equal(first.conversation.organizerId, null);
  assert.equal(concurrent.conversation.id, first.conversation.id);

  const requests = [
    request("/messages/conversations", customer, {}),
    ...[false, true].map((json) => {
      const headers = new Headers({ cookie: customer });

      if (json) headers.set("Content-Type", "application/json");

      return app.request("/v1/messages/conversations", {
        method: "POST",
        headers,
      });
    }),
  ];

  for (const response of requests) {
    const { conversation } = await readChatResponse(response, 201);

    assert.equal(conversation.organizerId, null);
    assert.equal(conversation.organizerSlug, null);
    assert.equal(conversation.organizerName, null);
  }

  const { conversation } = await readChatResponse(
    request("/messages/conversations", customer, {}),
    201,
  );
  const { id } = conversation;
  const existing = await db
    .insertInto("conversations")
    .values({
      customer_id: conversation.customerId,
      organizer_id: alphaId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const sent = await readChatResponse(
    request("/messages/conversation/messages", customer, {
      body: "This belongs in SALIKHA",
    }),
    201,
  );
  const resumed = await readChatResponse(
    request("/messages/conversation", customer),
  );

  assert.equal(resumed.conversation.id, id);
  assert.deepEqual(
    resumed.messages.map(({ id }: { id: string }) => id),
    [sent.message.id],
  );
  const saved = await db
    .selectFrom("conversations")
    .select("organizer_id")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(saved.organizer_id, null);

  const historical = await readChatResponse(
    request(`/messages/conversations/${existing.id}`, customer),
  );
  assert.equal(historical.conversation.organizerId, alphaId);
  assert.equal(historical.messages.length, 0);
  assert.equal(
    (await organizerInbox(alphaAdmin)).some(
      (item) => item.conversationId === id,
    ),
    false,
  );
  await readChatResponse(
    organizerChat(`/conversations/${id}`, alphaAdmin),
    404,
  );
  await readChatResponse(
    organizerChat(`/conversations/${id}/messages`, alphaAdmin, alphaId, {
      body: "No organizer access",
    }),
    404,
  );
  await assertRealtimeAccess(alphaAdmin, id, false);
});
