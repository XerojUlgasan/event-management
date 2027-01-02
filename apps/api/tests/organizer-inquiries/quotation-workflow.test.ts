import {
  insertPackageFixture,
  insertServiceFixture,
  insertPackageServiceFixture,
  revisePackageFixture,
  insertVenueFixture,
} from "../helpers/catalog-versions.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inquiryWorkflowSchema } from "@event-management/contracts/inquiry-workflow";
import {
  bookingEventDaySchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
} from "@event-management/contracts/quotations";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import { hashSessionToken } from "../../src/utils/session.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";
import {
  alphaId,
  betaId,
  pool,
  app,
  db,
  buyer,
  stranger,
  alphaAdmin,
  betaAdmin,
  systemAdmin,
  memberSystemAdmin,
  platformAdmin,
  alphaServiceId,
  request,
  submission,
  currentQuoteInput,
  draftInquiryDay,
  sendInquiryQuotation,
  changeDayWorkflow,
  eventDayPlan,
  inquiryCaller,
  expectDeskResponse,
} from "../helpers/organizer-inquiries.js";

function quotationDay<T extends { eventDayId: string }>(
  quotation: { days: T[] },
  dayId: string,
): T {
  const day = quotation.days.find(({ eventDayId }) => eventDayId === dayId);

  assert.ok(day, `quotation day ${dayId} missing`);

  return day;
}

async function pendingReviews(quotationId: string) {
  const result = await pool.query<{ id: string }>(
    "select id from event_days_quotation_reviews where quotation_id = $1 and status = 'pending' order by id",
    [quotationId],
  );

  return result.rows.map(({ id }) => id);
}

test("organizers can quote and revise package-free storefront inquiries within their own workspace", async () => {
  const {
    rows: [service],
  } = await insertServiceFixture(db, {
    organizer_id: betaId,
    name: "Beta Styling",
    slug: "quote-styling",
    description: "Styling",
    pricing_mode: "base_excess",
    base_price_minor: 150000,
    included_minutes: 60,
    extra_hour_rate_minor: 150000,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const created = await expectDeskResponse(
    request(`/organizers/${betaId}/inquiries`, buyer, {
      ...submission(),
      requestedDays: [
        {
          date: "2099-07-11",
          startsAt: "2099-07-11T02:00:00Z",
          endsAt: "2099-07-11T05:00:00Z",
          guestCount: 100,
          notes: "Customer garden",
          services: [{ serviceId: service.id, requestedHours: 3 }],
        },
      ],
    }),
    201,
  );
  const { inquiryId, conversationId } = created;
  const call = inquiryCaller(inquiryId, betaId, betaAdmin);
  const { bookingRequest } = await call("", 200);
  const day = bookingEventDaySchema.parse(bookingRequest.eventDays[0]);
  assert.equal(day.packageId, null);
  assert.equal(day.guestCount, 100);
  assert.equal(day.notes, "Customer garden");
  assert.equal(day.services[0]?.requestedHours, 3);
  const preparePath = `/quotations/prepare?eventDayId=${day.id}`;
  const historyPath = `/quotations?eventDayId=${day.id}`;
  await inquiryCaller(inquiryId, alphaId, alphaAdmin)(historyPath, 404);
  await inquiryCaller(inquiryId, betaId, alphaAdmin)(preparePath, 403);
  await inquiryCaller(inquiryId, betaId, buyer)(historyPath, 403);
  await changeDayWorkflow(
    call,
    {
      kind: "save_day",
      eventDayId: day.id,
      day: {
        ...eventDayPlan(day),
        services: [{ serviceId: alphaServiceId, requestedHours: 3 }],
      },
    },
    404,
  );

  const preparation = quotationPreparationSchema.parse(
    (await call(preparePath, 200)).preparation,
  );
  assert.equal(preparation.eventDayId, day.id);
  // One included hour plus two additional hours at the service's own rate.
  assert.deepEqual(
    preparation.items.map(({ item, amountMinor }) => [
      item.serviceId,
      item.part,
      item.quantity,
      amountMinor,
    ]),
    [
      [service.id, "base", 1, 150000],
      [service.id, "hours", 2, 300000],
    ],
  );

  const fee = (name: string, amountMinor: number, sortOrder: number) => ({
    id: randomUUID(),
    type: "fee" as const,
    name,
    description: null,
    fixedPriceMinor: amountMinor,
    sortOrder,
    packageId: null,
    venueId: null,
    serviceId: null,
    totalHours: null,
  });

  assert.equal(day.endsAt, null);
  const timedDay = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: day.id,
      day: { ...eventDayPlan(day), endsAt: "2099-07-11T05:00:00Z" },
    }),
  ).days[0]!;
  const basis = await currentQuoteInput(call, day.id);
  const venueFee = fee("Venue fee", 250000, basis.items.length);
  const draftInput = {
    ...basis,
    reviewed: true,
    items: [...basis.items, venueFee],
  };
  await call("/quotations/send", 400, {
    requestId: randomUUID(),
    days: [],
    expiryDays: null,
    downPayment: null,
  });
  await call("/quotations/draft", 400, {
    ...draftInput,
    expectedScopeRevision: undefined,
  });
  await call("/quotations/draft", 409, {
    ...draftInput,
    expectedScopeRevision: "0".repeat(64),
  });
  const { draft } = await call("/quotations/draft", 200, draftInput);

  const sendBody = (
    expectedDraftRevision: string,
    requestId = randomUUID(),
  ) => ({
    requestId,
    days: [
      {
        eventDayId: day.id,
        expectedDraftRevision,
        expectedPendingReviewIds: [],
      },
    ],
    expiryDays: null,
    downPayment: null,
  });

  await call("/quotations/send", 409, sendBody(randomUUID()));
  await inquiryCaller(inquiryId, alphaId, alphaAdmin)(
    "/quotations/send",
    404,
    sendBody(draft.revision),
  );
  await changeDayWorkflow(call, { kind: "confirm_day", eventDayId: day.id });
  const sendRequestId = randomUUID();
  const original = bookingQuotationSchema.parse(
    (
      await call(
        "/quotations/send",
        200,
        sendBody(draft.revision, sendRequestId),
      )
    ).quotation,
  );
  const originalDay = quotationDay(original, day.id);
  assert.equal(original.version, 1);
  assert.equal(original.totalAmountMinor, 700000);
  assert.deepEqual(
    originalDay.items.map(({ type }) => type),
    ["service", "service", "fee"],
  );
  const { app: edge } = await import("../../src/edge/server.js");
  const replay = await expectDeskResponse(
    edge.request(
      `/v1/organizer-operations/inquiries/${inquiryId}/quotations/send`,
      {
        method: "POST",
        headers: {
          cookie: betaAdmin,
          "X-Organizer-Id": betaId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sendBody(draft.revision, sendRequestId)),
      },
    ),
  );
  assert.deepEqual(replay.quotation, original);

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: day.id,
    day: { ...eventDayPlan(timedDay), guestCount: 120 },
  });
  const next = await currentQuoteInput(
    call,
    day.id,
    "Customer asked about pricing for 120 guests",
  );
  const revisedItems = [
    ...next.items,
    venueFee,
    fee("20 additional guests", 100000, 2),
  ];
  const { result: revisedDraft } = await draftInquiryDay(call, day.id, {
    revisionReason: "Customer asked about pricing for 120 guests",
    items: revisedItems,
  });
  const revisedRevision = (revisedDraft as { draft: { revision: string } })
    .draft.revision;
  const reviews = await pendingReviews(originalDay.id);
  assert.equal(reviews.length, 1);

  const revisedBody = (
    expectedPendingReviewIds: string[],
    requestId = randomUUID(),
  ) => ({
    requestId,
    days: [
      {
        eventDayId: day.id,
        expectedDraftRevision: revisedRevision,
        expectedPendingReviewIds,
      },
    ],
    expiryDays: null,
    downPayment: null,
  });

  await call("/quotations/send", 409, revisedBody([]));
  const outdatedHistory = await call(historyPath, 200);
  assert.equal(outdatedHistory.currentOffer, null);
  assert.equal(outdatedHistory.quotations[0].id, original.id);
  assert.equal(outdatedHistory.quotations[0].status, "outdated");
  await changeDayWorkflow(call, { kind: "confirm_day", eventDayId: day.id });
  const updateRequestId = randomUUID();
  const update = bookingQuotationSchema.parse(
    (await call("/quotations/send", 200, revisedBody(reviews, updateRequestId)))
      .quotation,
  );
  const updateDay = quotationDay(update, day.id);
  assert.equal(update.version, 2);
  assert.equal(update.totalAmountMinor, 800000);

  const audit = await pool.query(
    `select action, organizer_id, entity_id from audit_events
       where action = 'quotation.sent' and id = any($1::uuid[]) order by entity_id`,
    [[sendRequestId, updateRequestId]],
  );
  assert.deepEqual(
    audit.rows,
    [original.id, update.id].sort().map((id) => ({
      action: "quotation.sent",
      organizer_id: betaId,
      entity_id: id,
    })),
  );
  const quotePath = "/v1/organizer-operations/quotations";

  const review = (
    id: string,
    cookie: string,
    headers: Record<string, string>,
  ) => app.request(`${quotePath}/${id}`, { headers: { cookie, ...headers } });

  const current = review(update.id, betaAdmin, { "X-Organizer-Slug": "beta" });
  const updatedReview = await expectDeskResponse(current);
  assert.equal(
    (await current).headers.get("Cache-Control"),
    "private, no-store",
  );
  assert.equal(updatedReview.eventDayId, day.id);
  assert.equal(updatedReview.eventDate, day.date);
  assert.deepEqual(
    quotationDay<any>(updatedReview, day.id).items,
    updateDay.items,
  );
  const olderReview = await expectDeskResponse(
    review(original.id, betaAdmin, { "X-Organizer-Id": betaId }),
  );
  assert.equal(olderReview.amountMinor, 700000);
  await expectDeskResponse(
    review(original.id, alphaAdmin, { "X-Organizer-Id": alphaId }),
    404,
  );
  await expectDeskResponse(
    review(original.id, alphaAdmin, { "X-Organizer-Slug": "beta" }),
    403,
  );
  await expectDeskResponse(
    app.request(quotePath, { headers: { cookie: betaAdmin } }),
    403,
  );
  const membership = await pool.query(
    `insert into organizer_memberships (organizer_id, user_id, role)
     select $1, user_id, 'admin' from sessions where token_hash = $2 returning user_id`,
    [alphaId, hashSessionToken(betaAdmin.slice("em_session=".length))],
  );

  try {
    const list = async (organizerId: string) =>
      expectDeskResponse(
        app.request(quotePath, {
          headers: { cookie: betaAdmin, "X-Organizer-Id": organizerId },
        }),
      );

    assert.ok(
      (await list(betaId)).quotations.some(
        ({ id }: { id: string }) => id === update.id,
      ),
    );
    assert.ok(
      !(await list(alphaId)).quotations.some(
        ({ id }: { id: string }) => id === original.id,
      ),
    );
    await expectDeskResponse(
      review(original.id, betaAdmin, {
        "X-Organizer-Id": alphaId,
        "X-Organizer-Slug": "beta",
      }),
      403,
    );
  } finally {
    await pool.query(
      "delete from organizer_memberships where organizer_id = $1 and user_id = $2",
      [alphaId, membership.rows[0].user_id],
    );
  }

  const earlier = bookingQuotationSchema.parse(
    (await expectDeskResponse(request(`/quotations/${original.id}`, buyer)))
      .quotation,
  );
  assert.equal(earlier.status, "outdated");
  assert.deepEqual(quotationDay(earlier, day.id).items, originalDay.items);
  assert.equal(
    (await expectDeskResponse(request(`/quotations/${update.id}`, buyer)))
      .quotation.totalAmountMinor,
    800000,
  );
  await expectDeskResponse(request(`/quotations/${update.id}`, stranger), 404);
  const messages = await pool.query(
    "select quotation_id from messages where conversation_id = $1 and quotation_id is not null order by created_at",
    [conversationId],
  );
  assert.deepEqual(
    messages.rows.map(({ quotation_id }) => quotation_id),
    [original.id, update.id],
  );
});

test("mixed storefront quotations preserve package inclusions and can replace an archived catalog proposal", async () => {
  const {
    rows: [cover, thumbnail],
  } = await pool.query(
    `insert into media_assets (organizer_id, kind, source, storage_key, mime_type, byte_size)
     values ($1, 'image', 'upload', 'catalog/coordination-package.png', 'image/png', 100),
            ($1, 'image', 'upload', 'catalog/coordination-service.png', 'image/png', 100) returning id`,
    [betaId],
  );

  const service = await insertServiceFixture(db, {
    organizer_id: betaId,
    name: "Beta Coordination",
    slug: "quote-coordination",
    description: "Coordination",
    base_price_minor: 120000,
    thumbnail_media_id: thumbnail.id,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const serviceId = service.rows[0].id;

  const pkg = await insertPackageFixture(db, {
    organizer_id: betaId,
    name: "Coordination package",
    slug: "quote-coordination-package",
    max_guests: 100,
    price: 10000,
    duration_minutes: 180,
    contents: JSON.stringify({
      inclusions: [],
      exclusions: [],
    }),
    thumbnail_media_id: cover.id,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  await insertPackageServiceFixture(db, {
    organizer_id: betaId,
    package_id: pkg.rows[0].id,
    service_id: serviceId,
  });

  const venue = await insertVenueFixture(db, {
    organizer_id: betaId,
    name: "Social hall",
    slug: "quote-social-hall",
    fixed_price_pesos: 1000,
    published_at: new Date(),
  }).then((row) => ({ rows: [row] }));

  const date = "2099-07-11";
  const siblingDate = "2099-07-12";
  const packageId: string = pkg.rows[0].id;
  const venueId: string = venue.rows[0].id;

  const intake = {
    ...submission(),
    requestedDays: [date, siblingDate].map((date) => ({
      date,
      startsAt: `${date}T02:00:00Z`,
      endsAt: `${date}T05:00:00Z`,
      guestCount: 40,
      packageId,
      venueId,
      services: [{ serviceId, requestedHours: 3 }],
    })),
  };

  const { inquiryId } = await expectDeskResponse(
    request(`/organizers/${betaId}/inquiries`, buyer, intake),
    201,
  );
  const call = inquiryCaller(inquiryId, betaId, betaAdmin);
  const { bookingRequest, catalogPreview } = await call("", 200);
  assert.deepEqual(catalogPreview, {
    packagePhotoUrl: `/v1/catalog-media/${cover.id}`,
    services: [
      {
        id: serviceId,
        name: "Beta Coordination",
        included: true,
        photoUrl: `/v1/catalog-media/${thumbnail.id}`,
      },
    ],
  });

  const days = bookingRequest.eventDays.map((day: unknown) =>
    bookingEventDaySchema.parse(day),
  ) as BookingEventDay[];

  const [first, sibling] = days;

  for (const day of days) {
    assert.equal(day.venueId, venueId);
    assert.equal(day.services[0]?.requestedHours, 3);
    assert.equal(day.services[0]?.included, true);
  }

  const originalInput = await currentQuoteInput(call, first.id);
  assert.deepEqual(
    originalInput.items.map(({ type }) => type),
    ["package", "venue"],
  );

  const firstQuote = await sendInquiryQuotation(call, inquiryId);
  assert.equal(firstQuote.totalAmountMinor, 2200000);
  assert.equal(firstQuote.days.length, 2);
  const firstSentDay = quotationDay(firstQuote, first.id);
  assert.equal(firstSentDay.totalAmountMinor, 1100000);
  assert.deepEqual(
    firstSentDay.items.map(({ type }) => type),
    ["package", "venue"],
  );

  const afterClear = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: first.id,
      day: {
        ...eventDayPlan(first),
        venueId: null,
        services: [],
        startsAt: `${date}T01:00:00Z`,
        endsAt: `${date}T10:00:00Z`,
      },
    }),
  );
  assert.equal(
    afterClear.days.find(({ id }) => id === first.id)?.services.length,
    0,
  );
  assert.deepEqual(
    afterClear.days.find(({ id }) => id === sibling.id),
    sibling,
  );
  const additionalDate = "2099-07-13";
  const expanded = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "save_day",
      eventDayId: null,
      day: {
        ...eventDayPlan(first),
        date: additionalDate,
        startsAt: null,
        endsAt: null,
        packageId: null,
        services: [],
      },
    }),
  );

  const additional = expanded.days.find(({ date }) => date === additionalDate)!;

  assert.equal(additional.venueId, venueId);
  assert.equal(additional.packageId, null);
  assert.deepEqual(additional.services, []);

  await currentQuoteInput(call, first.id, "Remove day venue and services");
  const reviews = await pendingReviews(firstSentDay.id);
  assert.ok(reviews.length > 0);
  // The review records the included charge even when the standalone service costs ₱1,200.
  assert.deepEqual(
    (
      await pool.query(
        `select previous_snapshot->>'pricingMode' as mode,
                (previous_snapshot->>'basePriceMinor')::int as base
         from event_days_quotation_reviews
         where quotation_id = $1 and change_type = 'service'`,
        [firstSentDay.id],
      )
    ).rows,
    [{ mode: "fixed", base: 0 }],
  );
  const revised = await sendInquiryQuotation(call, inquiryId, {
    drafts: {
      [first.id]: { revisionReason: "Remove day venue and services" },
    },
  });
  const revisedFirst = quotationDay(revised, first.id);
  assert.equal(revisedFirst.totalAmountMinor, 1000000);
  assert.deepEqual(
    revisedFirst.items.map(({ type }) => type),
    ["package"],
  );
  const firstHistory = await call("/quotations", 200);

  const old = bookingQuotationSchema.parse(
    firstHistory.quotations.find(
      ({ id }: { id: string }) => id === firstQuote.id,
    ),
  );

  assert.equal(old.status, "outdated");
  assert.deepEqual(quotationDay(old, first.id).items, firstSentDay.items);
  assert.equal(firstHistory.currentOffer.id, revised.id);
  assert.equal(quotationDay(revised, sibling.id).totalAmountMinor, 1100000);

  await pool.query("update packages set archived_at = now() where id = $1", [
    packageId,
  ]);
  const archived = await call("", 200);
  assert.equal(archived.catalogPreview.packagePhotoUrl, null);
  const archivedBasis = quotationPreparationSchema.parse(
    (await call(`/quotations/prepare?eventDayId=${first.id}`, 200)).preparation,
  );
  assert.ok(
    archivedBasis.blockers.some((blocker) => blocker.includes("unavailable")),
  );
  await draftInquiryDay(call, first.id, {}, 409);
  await call("/quotations/send", 409, {
    requestId: randomUUID(),
    days: [
      {
        eventDayId: first.id,
        expectedDraftRevision: randomUUID(),
        expectedPendingReviewIds: [],
      },
    ],
    expiryDays: null,
    downPayment: null,
  });
  const latest = inquiryWorkflowSchema.parse(await call("/workflow", 200));
  const { package: replacement } = await call("/custom-package", 200, {
    eventDayId: first.id,
    expectedBookingUpdatedAt: latest.bookingRevision,
    name: "Replacement proposal",
    maxGuests: 100,
    price: { kind: "fixed", currency: "PHP", amountMinor: 900000 },
  });
  assert.deepEqual(
    (
      await pool.query(
        "select p.organizer_id, v.published_at from packages p join package_versions v on v.id = p.current_version_id where p.id = $1",
        [replacement.id],
      )
    ).rows,
    [{ organizer_id: betaId, published_at: null }],
  );
  const query = `/package?eventDayId=${first.id}`;
  const proposal = await call(query, 200);
  assert.equal(proposal.customPackage.id, replacement.id);
  assert.notEqual(proposal.package?.id, replacement.id);

  const workflowNow = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  const freshDay = workflowNow.days.find(({ id }) => id === first.id)!;

  const freshSibling = workflowNow.days.find(({ id }) => id === sibling.id)!;

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: first.id,
    day: { ...eventDayPlan(freshDay), packageId: replacement.id },
  });
  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId: sibling.id,
    day: { ...eventDayPlan(freshSibling), packageId: replacement.id },
  });
  const next = await currentQuoteInput(
    call,
    first.id,
    "Replace archived catalog package",
  );
  assert.equal(next.items[0]?.packageId, replacement.id);
  assert.equal(next.currentOffer, null);
  const replaced = await sendInquiryQuotation(call, inquiryId, {
    drafts: {
      [first.id]: { revisionReason: "Replace archived catalog package" },
      [sibling.id]: { revisionReason: "Replace archived catalog package" },
    },
  });
  assert.equal(quotationDay(replaced, first.id).totalAmountMinor, 900000);
  assert.equal(
    (await call(`/package?eventDayId=${sibling.id}`, 200)).customPackage.id,
    replacement.id,
  );
});

test("an authorized admin can confirm despite an old owner-only rule, pinning one private handoff on retry", async () => {
  const organizer = randomUUID();
  const offerPackage = randomUUID();
  await pool.query(
    "insert into organizers(id,name,slug,published_at) values($1,'Confirmation Events','confirmation-events',now())",
    [organizer],
  );
  await activateOrganizerSubscription(pool, organizer);
  await insertPackageFixture(db, {
    id: offerPackage,
    organizer_id: organizer,
    name: "Classic",
    slug: "classic",
    max_guests: 150,
    price: 15000,
    published_at: new Date(),
  });
  await pool.query(
    `insert into organizer_memberships(organizer_id,user_id,role,activated_at)
      select $1,user_id,role,activated_at from organizer_memberships where organizer_id=$2`,
    [organizer, alphaId],
  );
  await pool.query(
    `insert into organizer_memberships(organizer_id,user_id,role)
      select $1,user_id,'customer' from sessions where token_hash=any($2::text[])
      on conflict (organizer_id,user_id) do update set role=excluded.role,activated_at=null`,
    [
      organizer,
      [systemAdmin, platformAdmin].map((cookie) =>
        hashSessionToken(cookie.slice("em_session=".length)),
      ),
    ],
  );
  const dates = ["2099-07-08", "2099-07-09"];

  const { inquiryId, conversationId } = await expectDeskResponse(
    request(`/organizers/${organizer}/inquiries`, buyer, {
      ...submission(),
      requestedDays: dates.map((date) => ({
        date,
        guestCount: 80,
        packageId: offerPackage,
      })),
    }),
    201,
  );

  const path = `/v1/organizer-operations/inquiries/${inquiryId}`;
  const call = inquiryCaller(inquiryId, organizer, alphaAdmin);
  const manager = inquiryCaller(inquiryId, organizer, memberSystemAdmin);
  const initialWorkflow = inquiryWorkflowSchema.parse(
    await call("/workflow", 200),
  );
  const [sibling, originalDay] = initialWorkflow.days;
  const eventDayId = originalDay.id;
  const confirmationPath = "/confirmation";
  const initial = confirmationStateSchema.parse(
    await call(confirmationPath, 200),
  );
  assert.equal(initial.bookingRequestId, inquiryId);
  assert.equal(initial.readOnly, false);
  assert.equal(initial.canConfirm, false);
  assert.equal(initial.confirmed, null);
  assert.equal(initial.currentQuotation, null);
  assert.ok(initial.blockers.length > 0);

  await pool.query(
    `update organizers set confirmation_rule=jsonb_build_object(
      'authority','owner','evidencePrompt','Record the signed agreement reference',
      'revision',gen_random_uuid(),'updatedAt',now(),'updatedBy',m.user_id)
      from organizer_memberships m
      where organizers.id=$1 and m.organizer_id=organizers.id and m.role='owner'`,
    [organizer],
  );
  const times = [
    {
      startsAt: "2099-07-08T02:00:00.000Z",
      endsAt: "2099-07-08T05:00:00.000Z",
    },
    {
      startsAt: "2099-07-09T09:30:00.000Z",
      endsAt: "2099-07-09T16:30:00.000Z",
    },
  ];
  let bookingRevision = initialWorkflow.bookingRevision;

  for (const [index, day] of initialWorkflow.days.entries()) {
    const response = await expectDeskResponse(
      request(
        `/booking-requests/${inquiryId}/requested-days/${day.id}/times`,
        buyer,
        { ...times[index], expectedUpdatedAt: bookingRevision },
        "PATCH",
      ),
    );
    bookingRevision = response.bookingRequest.updatedAt;

    const readback = response.bookingRequest.eventDays.find(
      ({ id }: { id: string }) => id === day.id,
    );

    assert.equal(readback.startsAt, times[index]!.startsAt);
    assert.equal(readback.endsAt, times[index]!.endsAt);
  }

  await currentQuoteInput(call, eventDayId);
  const first = await sendInquiryQuotation(call, inquiryId);
  const firstDayQuote = quotationDay(first, eventDayId);
  const firstConfirmation = { quotationId: first.id };
  assert.equal(firstDayQuote.totalAmountMinor, 1_500_000);
  assert.equal(
    (await manager(confirmationPath, 200)).currentQuotation.id,
    first.id,
  );
  await manager("/confirmation", 409, firstConfirmation);

  await revisePackageFixture(db, offerPackage, { price: 18000 });
  assert.equal(
    (await call(confirmationPath, 200)).currentQuotation.totalAmountMinor,
    first.totalAmountMinor,
  );
  assert.equal(
    (await currentQuoteInput(call, sibling.id)).items[0]?.fixedPriceMinor,
    1_500_000,
  );
  const current = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  for (const day of current.days) {
    await call("/use-latest-version", 200, {
      eventDayId: day.id,
      kind: "package",
      itemId: offerPackage,
      expectedDayUpdatedAt: day.updatedAt,
    });
  }

  const plan = inquiryWorkflowSchema.parse(await call("/workflow", 200));

  const kept = plan.days.find(({ id }) => id === eventDayId)!;

  await changeDayWorkflow(call, {
    kind: "save_day",
    eventDayId,
    day: {
      ...eventDayPlan(kept),
      startsAt: "2099-07-09T10:30:00.000Z",
      guestCount: 100,
      setup: "2–3 pm",
    },
  });
  assert.equal((await call(confirmationPath, 200)).canConfirm, false);
  const draftInput = {
    ...(await currentQuoteInput(call, eventDayId, "Confirmed guest count")),
    reviewed: true,
  };
  const { draft } = await call("/quotations/draft", 200, draftInput);
  await call("/quotations/draft", 409, draftInput);
  await inquiryCaller(inquiryId, organizer, buyer)(
    "/quotations/draft",
    403,
    draftInput,
  );
  assert.equal((await call(confirmationPath, 200)).currentQuotation, null);
  const readyDraft = await currentQuoteInput(
    call,
    eventDayId,
    "Confirmed guest count",
  );
  assert.equal(readyDraft.expectedDraftRevision, draft.revision);
  const reviews = await pendingReviews(firstDayQuote.id);
  assert.equal(reviews.length, 3);
  const second = await sendInquiryQuotation(call, inquiryId, {
    drafts: {
      [eventDayId]: {
        revisionReason: "Confirmed guest count",
      },
      [sibling.id]: { revisionReason: "Updated package price" },
    },
  });
  const secondDayQuote = quotationDay(second, eventDayId);
  assert.equal(second.version, 2);
  assert.equal(second.previousQuotationId, first.id);
  assert.equal(secondDayQuote.totalAmountMinor, 1_800_000);
  await expectDeskResponse(
    request(`/quotations/${second.id}/response`, buyer, {
      action: "accepted",
      message: null,
    }),
  );

  const consultation = inquiryWorkflowSchema.parse(
    await changeDayWorkflow(call, {
      kind: "schedule_consultation",
      type: "visit",
      date: "2099-07-03",
      time: "10:00",
      location: "Venue entrance",
    }),
  ).consultations[0]!;
  await changeDayWorkflow(call, {
    kind: "record_consultation_outcome",
    consultationId: consultation.id,
    decisions: "Review the loading bay.",
    nextAction: "Confirm venue access",
    dueOn: null,
  });
  assert.equal((await manager(confirmationPath, 200)).canConfirm, true);
  const confirmation = { quotationId: second.id };
  await manager("/confirmation", 409, firstConfirmation);
  await call("/confirmation", 400, { quotationId: second.id, eventDayId });

  const { SMALL_JSON_BODY_LIMIT_BYTES } =
    await import("../../src/constants/http.js");
  const json = JSON.stringify(confirmation);
  const oversized = await app.request(path + "/confirmation", {
    method: "POST",
    headers: {
      cookie: alphaAdmin,
      "X-Organizer-Id": organizer,
      "Content-Type": "application/json",
    },
    body:
      json +
      " ".repeat(SMALL_JSON_BODY_LIMIT_BYTES + 1 - Buffer.byteLength(json)),
  });
  assert.equal(oversized.status, 413);
  const inactiveOwner = await pool.query(
    "update organizer_memberships set activated_at=null where organizer_id=$1 and role='owner'",
    [organizer],
  );
  assert.equal(inactiveOwner.rowCount, 1);

  try {
    for (const { cookie, status, workspace } of [
      { cookie: buyer, status: 403, workspace: organizer },
      { cookie: systemAdmin, status: 404, workspace: organizer },
      { cookie: platformAdmin, status: 404, workspace: organizer },
      { cookie: alphaAdmin, status: 403, workspace: organizer },
      { cookie: betaAdmin, status: 404, workspace: betaId },
      { cookie: "", status: 401, workspace: organizer },
    ]) {
      const denied = inquiryCaller(inquiryId, workspace, cookie);
      await denied(confirmationPath, status);
      await denied("/confirmation", status, confirmation);
    }
  } finally {
    await pool.query(
      "update organizer_memberships set activated_at=now() where organizer_id=$1 and role='owner'",
      [organizer],
    );
  }

  const results = await Promise.all([
    manager("/confirmation", 200, confirmation),
    manager("/confirmation", 200, confirmation),
  ]);
  const pinned = confirmationStateSchema.parse(results[0]);
  assert.deepEqual(results[0].confirmed, results[1].confirmed);
  assert.equal(pinned.confirmed?.quotation.id, second.id);
  assert.equal(pinned.timeZone, "Asia/Manila");
  assert.deepEqual(pinned.confirmed?.tasks, [
    { action: "Confirm venue access", dueOn: null },
  ]);
  assert.deepEqual(await call(confirmationPath, 200), pinned);
  assert.equal(pinned.readOnly, true);
  assert.equal(pinned.canConfirm, false);
  assert.deepEqual(await call("/confirmation", 200, confirmation), pinned);
  await manager("/confirmation", 409, firstConfirmation);
  const siblings = inquiryWorkflowSchema.parse(
    await call("/workflow", 200),
  ).days;
  assert.ok(siblings.every(({ status }) => status === "scheduled"));
  assert.equal(
    (
      await pool.query(
        "select id from messages where conversation_id=$1 and inquiry_milestone='booking_confirmed'",
        [conversationId],
      )
    ).rowCount,
    1,
  );
  const { rows: briefs } = await pool.query(
    "select event_day_id, quotation_id, evidence from inquiry_event_briefs where booking_request_id=$1",
    [inquiryId],
  );
  assert.deepEqual(
    new Set(
      briefs.map(
        ({ event_day_id, quotation_id }) => `${event_day_id}:${quotation_id}`,
      ),
    ),
    new Set(second.days.map(({ eventDayId, id }) => `${eventDayId}:${id}`)),
  );
  assert.ok(briefs.every(({ evidence }) => evidence === null));
  const thread = await request(
    `/messages/conversations/${conversationId}`,
    buyer,
  );
  assert.equal(thread.status, 200);
  const visible = await thread.text();
  assert.match(visible, /Booking confirmed for quotation version 2/);
  assert.doesNotMatch(
    visible,
    /Confirm venue access|Record the signed agreement reference/,
  );
  const customerHistory = await expectDeskResponse(
    request(
      `/booking-requests/${inquiryId}/quotations?eventDayId=${eventDayId}`,
      buyer,
    ),
  );
  assert.deepEqual(
    customerHistory.quotations.map(
      (quotation: unknown) =>
        quotationDay(bookingQuotationSchema.parse(quotation), eventDayId).items,
    ),
    [secondDayQuote.items, firstDayQuote.items],
  );
  assert.doesNotMatch(
    JSON.stringify(customerHistory),
    /Confirm venue access|Record the signed agreement reference/,
  );
  assert.equal(
    (await call("", 200)).bookingRequest.salesMilestone,
    "booking_confirmed",
  );
  await call("/quotations/draft", 200, {
    ...(await currentQuoteInput(call, eventDayId, "After confirmation")),
    reviewed: true,
  });
});
