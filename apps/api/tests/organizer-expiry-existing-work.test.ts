import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import {
  createExpiryFixture,
  type ExpiryFixture,
} from "./helpers/expiry-fixture.js";
import { r2Fixture } from "./helpers/r2-fixture.js";
import { setTestConfig } from "./helpers/set-test-config.js";

let f: ExpiryFixture;

before(async () => {
  f = await createExpiryFixture();
});
after(() => f?.close());

async function read(response: Response, status = 200) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));

  return body;
}

test("expired organizers can continue bookings and quotations while shared cards withdraw", async (t) => {
  const buyer = await f.session("work-buyer");
  const stranger = await f.session("work-stranger");
  const owner = await f.session("work-owner", "customer", {
    id: f.alphaId,
    role: "owner",
  });
  const inquiryMember = await f.session("inquiry-member", "customer", {
    id: f.alphaId,
    role: "customer",
  });
  const betaOwner = await f.session("work-beta-owner", "customer", {
    id: f.betaId,
    role: "owner",
  });
  const bytes = Buffer.from("booking photo");
  const {
    rows: [photo],
  } = await f.pool.query(
    "insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size) values ($1, 'image', 'upload', 'catalog/booking-test.png', 'image/png', $2) returning id",
    [f.alphaId, bytes.length],
  );
  const {
    rows: [pkg],
  } = await f.pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price, published_at, thumbnail_media_id) values ($1, 'Package', 'work-package', 50, 10000, now(), $2) returning id",
    [f.alphaId, photo.id],
  );
  const {
    rows: [service],
  } = await f.pool.query(
    "insert into services (organizer_id, name, slug, description, base_price_minor, published_at, thumbnail_media_id) values ($1, 'Service', 'work-service', 'Service', 100000, now(), $2) returning id",
    [f.alphaId, photo.id],
  );
  const {
    rows: [venue],
  } = await f.pool.query(
    "insert into venues (organizer_id, name, slug, description, published_at, thumbnail_media_id, fixed_price_pesos) values ($1, 'Venue', 'work-venue', 'Venue', now(), $2, 5000) returning id",
    [f.alphaId, photo.id],
  );
  const { inquiryId, conversationId } = await read(
    await f.request(`/organizers/${f.alphaId}/inquiries`, {
      cookie: buyer.cookie,
      body: {
        submissionKey: randomUUID(),
        eventType: "Anniversary",
        contactName: "Buyer",
        phoneNumber: "09171234567",
        timeZone: "Asia/Manila",
        budget: "15000 PHP",
        notes: "Garden",
        requestedDays: [
          {
            date: "2099-07-08",
            startsAt: "2099-07-08T02:00:00Z",
            endsAt: "2099-07-08T05:00:00Z",
            guestCount: 40,
            packageId: pkg.id,
            venueId: venue.id,
            services: [{ serviceId: service.id, requestedHours: 3 }],
          },
        ],
      },
    }),
    201,
  );

  const desk = (
    path: string,
    body?: unknown,
    cookie = owner.cookie,
    slug = "alpha",
  ) =>
    f.request(`/organizer-operations${path}`, {
      cookie,
      headers: { "X-Organizer-Slug": slug },
      ...(body === undefined ? {} : { body }),
    });

  const booking = (
    await read(
      await f.request(`/booking-requests/${inquiryId}`, {
        cookie: buyer.cookie,
      }),
    )
  ).bookingRequest;
  const dayId = booking.eventDays[0].id;
  const detail = await read(await desk(`/inquiries/${inquiryId}`));
  const cardId = randomUUID();
  const card = (
    await read(
      await desk(`/conversations/${conversationId}/messages`, {
        body: "A listing",
        requestId: cardId,
        answeredCustomerMessageId: detail.attention.lastCustomerMessageId,
        catalogItem: { kind: "package", id: pkg.id },
      }),
      201,
    )
  ).message;
  assert.equal(card.sharedCatalog.withdrawn, false);
  const manual = await read(
    await f.request("/booking-requests", {
      cookie: buyer.cookie,
      body: {
        submissionKey: randomUUID(),
        eventType: "Birthday",
        contactName: "Buyer",
        phoneNumber: "09171234567",
        timeZone: "Asia/Manila",
        requestedDays: [
          { date: "2099-08-08", guestCount: 20, packageId: pkg.id },
        ],
        specialRequests: "Manual",
        budget: "1000 PHP",
      },
    }),
    201,
  );
  await f.setExpiry(f.alphaId, "-1 second");
  assert.equal(
    (await read(await desk(`/inquiries/${inquiryId}/catalog?kind=package`)))
      .items[0].id,
    pkg.id,
  );
  const expiredDetail = await read(await desk(`/inquiries/${inquiryId}`));
  assert.equal(
    expiredDetail.catalogPreview.packagePhotoUrl,
    `/v1/catalog-media/${photo.id}`,
  );
  const count = Number(
    (
      await f.pool.query(
        "select count(*) from messages where conversation_id=$1",
        [conversationId],
      )
    ).rows[0].count,
  );
  const refused = await read(
    await desk(`/conversations/${conversationId}/messages`, {
      body: "Another listing",
      requestId: randomUUID(),
      catalogItem: { kind: "package", id: pkg.id },
    }),
    409,
  );
  assert.match(refused.error, /This listing is unavailable/);
  assert.equal(
    Number(
      (
        await f.pool.query(
          "select count(*) from messages where conversation_id=$1",
          [conversationId],
        )
      ).rows[0].count,
    ),
    count,
  );
  const thread = await read(
    await f.request(`/messages/conversations/${conversationId}`, {
      cookie: buyer.cookie,
    }),
  );

  const oldCard = thread.messages.find(
    (m: { id: string }) => m.id === cardId,
  ).sharedCatalog;

  assert.equal(oldCard.withdrawn, true);
  assert.equal(oldCard.url, null);
  assert.equal(oldCard.name, card.sharedCatalog.name);
  assert.equal(oldCard.photoUrl, card.sharedCatalog.photoUrl);
  const inbox = await read(
    await f.request("/messages/conversations", { cookie: buyer.cookie }),
  );

  const listed = inbox.conversations.find(
    (c: { id: string }) => c.id === conversationId,
  );

  assert.equal(listed.lastMessage.sharedCatalog.withdrawn, true);
  setTestConfig(r2Fixture);
  t.mock.method(globalThis, "fetch", async () => new Response(bytes));

  for (const [kind, id] of [
    ["package", pkg.id],
    ["service", service.id],
    ["venue", venue.id],
  ]) {
    const path = `/catalog-media/bookings/${inquiryId}/${kind}/${id}`;

    for (const cookie of [buyer.cookie, owner.cookie, inquiryMember.cookie]) {
      const response = await f.request(path, { cookie });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }

    for (const cookie of [undefined, stranger.cookie, betaOwner.cookie])
      assert.equal((await f.request(path, { cookie })).status, 404);
  }

  const {
    rows: [unselected],
  } = await f.pool.query(
    "insert into packages (organizer_id, name, slug, max_guests, price, published_at, thumbnail_media_id) values ($1, 'Unselected', 'unselected', 50, 1000, now(), $2) returning id",
    [f.alphaId, photo.id],
  );
  assert.equal(
    (
      await f.request(
        `/catalog-media/bookings/${inquiryId}/package/${unselected.id}`,
        { cookie: buyer.cookie },
      )
    ).status,
    404,
  );
  const manualPath = `/catalog-media/bookings/${manual.bookingRequest.id}/package/${pkg.id}`;
  assert.equal(
    (await f.request(manualPath, { cookie: inquiryMember.cookie })).status,
    404,
  );
  assert.equal(
    (await f.request(manualPath, { cookie: buyer.cookie })).status,
    200,
  );
  await f.pool.query(
    "update booking_requests set submitted_at=null where id=$1",
    [manual.bookingRequest.id],
  );
  assert.equal(
    (await f.request(manualPath, { cookie: buyer.cookie })).status,
    404,
  );
  const savedPhoto = await f.request(
    card.sharedCatalog.photoUrl.replace(/^\/v1/, ""),
    { cookie: buyer.cookie },
  );
  assert.equal(savedPhoto.status, 200);
  assert.deepEqual(Buffer.from(await savedPhoto.arrayBuffer()), bytes);
  const base = `/inquiries/${inquiryId}`;
  const workflow = await read(await desk(`${base}/workflow`));
  await read(
    await desk(`${base}/workflow`, {
      requestId: randomUUID(),
      expectedRevision: workflow.revision,
      expectedBookingRevision: workflow.bookingRevision,
      action: { kind: "confirm_day", eventDayId: dayId },
    }),
  );
  const preparation = (
    await read(await desk(`${base}/quotations/prepare?eventDayId=${dayId}`))
  ).preparation;

  const draft = (
    await read(
      await desk(`${base}/quotations/draft`, {
        eventDayId: dayId,
        expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
        expectedDraftRevision: preparation.draft?.revision ?? null,
        expectedPricingRevision: preparation.expectedPricingRevision,
        expectedScopeRevision: preparation.expectedScopeRevision,
        currentOffer: preparation.currentOffer,
        revisionReason: null,
        terms: null,
        items: preparation.items.map(({ item }: { item: unknown }) => item),
        reviewed: true,
      }),
    )
  ).draft;

  const sent = await read(
    await desk(`${base}/quotations/send`, {
      requestId: randomUUID(),
      days: [
        {
          eventDayId: dayId,
          expectedDraftRevision: draft.revision,
          expectedPendingReviewIds: [],
        },
      ],
      terms: null,
      expiryDays: null,
      downPayment: null,
    }),
  );
  assert.ok(sent.quotation.id);
  const notified = await f.pool.query(
    "select recipient_user_id from notifications where type='quotation_sent' and organizer_id=$1",
    [f.alphaId],
  );
  assert.deepEqual(
    notified.rows.map((row) => row.recipient_user_id),
    [buyer.userId],
  );
  await read(await desk(`${base}/quotations`));
  // Seed an already-scheduled day to exercise the existing preparation views.
  await f.pool.query(
    "update event_days set status='scheduled', starts_at='2099-07-08T02:00:00Z', ends_at='2099-07-08T05:00:00Z' where id=$1",
    [dayId],
  );
  await read(await desk(`${base}/preparation`));
  await read(
    await f.request(`/messages/conversations/${conversationId}/preparation`, {
      cookie: buyer.cookie,
    }),
  );
  await read(await desk("/schedule?month=2099-07-01"));
  await read(
    await f.request(`/booking-requests/${inquiryId}`, { cookie: buyer.cookie }),
  );
  await read(
    await f.request(
      `/booking-requests/${inquiryId}/quotations?eventDayId=${dayId}`,
      { cookie: buyer.cookie },
    ),
  );
  await f.setExpiry(f.alphaId, "1 month");
  const renewed = await read(
    await f.request(`/messages/conversations/${conversationId}`, {
      cookie: buyer.cookie,
    }),
  );
  assert.equal(
    renewed.messages.find((m: { id: string }) => m.id === cardId).sharedCatalog
      .withdrawn,
    false,
  );
});
