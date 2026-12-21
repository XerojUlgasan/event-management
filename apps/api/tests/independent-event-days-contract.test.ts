import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBookingDraftPatch,
  bookingDraftFieldsSchema,
  bookingDraftPatchSchema,
  requestedDaysSchema,
} from "@event-management/contracts/booking-draft";
import {
  createBookingRequestSchema,
  inquiryTerminalState,
  saveRequestedDayTimesSchema,
} from "@event-management/contracts/booking-requests";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import {
  confirmationStateSchema,
  confirmInquirySchema,
} from "@event-management/contracts/inquiry-confirmation";
import {
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  saveInquiryWorkflowSchema,
} from "@event-management/contracts/inquiry-workflow";
import {
  keepQuotationSchema,
  organizerQuotationComparisonSchema,
  quotationHistorySchema,
  quotationItemInputSchema,
  quotationItemSchema,
  quotationSchema,
  saveQuotationDraftSchema,
  sendQuotationSchema,
} from "@event-management/contracts/quotations";
import { notificationContentSchema } from "@event-management/contracts/notifications";
import { conversationMessageAddedSchema } from "@event-management/contracts/realtime-events";
import { OpenAPIHono } from "@hono/zod-openapi";

const ids = {
  first: "11111111-1111-4111-8111-111111111111",
  second: "22222222-2222-4222-8222-222222222222",
  package: "33333333-3333-4333-8333-333333333333",
  venue: "44444444-4444-4444-8444-444444444444",
  service: "55555555-5555-4555-8555-555555555555",
  quote: "66666666-6666-4666-8666-666666666666",
  review: "77777777-7777-4777-8777-777777777777",
  request: "88888888-8888-4888-8888-888888888888",
};

const days = [
  {
    eventDayId: ids.second,
    date: "2027-01-16",
    guestCount: 80,
    packageId: ids.package,
    venueId: ids.venue,
    services: [{ serviceId: ids.service, requestedHours: 6 }],
  },
  {
    eventDayId: ids.first,
    date: "2027-01-15",
    guestCount: 30,
    packageId: ids.package,
    venueId: ids.venue,
    services: [{ serviceId: ids.service, requestedHours: 4 }],
  },
];

const inquiry = {
  submissionKey: ids.request,
  eventType: "Wedding",
  contactName: "Customer",
  phoneNumber: "+639171234567",
  timeZone: "Asia/Manila",
  requestedDays: days,
};

test("dated submissions retain each day's selections and allow shared catalog items", () => {
  const parsed = requestedDaysSchema.parse(days);
  assert.deepEqual(
    parsed.map((day) => [
      day.eventDayId,
      day.date,
      day.guestCount,
      day.services?.[0]?.requestedHours,
    ]),
    [
      [ids.second, "2027-01-16", 80, 6],
      [ids.first, "2027-01-15", 30, 4],
    ],
  );
  assert.equal(organizerInquirySchema.safeParse(inquiry).success, true);
  assert.equal(createBookingRequestSchema.safeParse(inquiry).success, true);
  assert.equal(
    createBookingRequestSchema.safeParse({
      ...inquiry,
      submissionKey: undefined,
    }).success,
    false,
  );
});

test("each submitted day needs a selection, while a draft may collect it later", () => {
  const emptyDay = { date: "2027-01-17", guestCount: 30 };
  const packageOnly = { ...days[0], venueId: null, services: [] };
  const venueOnly = { ...days[1], packageId: null, services: [] };
  const servicesOnly = {
    ...emptyDay,
    services: [{ serviceId: ids.service }],
  };
  const requestedDays = [packageOnly, venueOnly, servicesOnly];

  assert.equal(
    createBookingRequestSchema.safeParse({ ...inquiry, requestedDays }).success,
    true,
  );
  assert.equal(
    organizerInquirySchema.safeParse({ ...inquiry, requestedDays }).success,
    true,
  );
  assert.equal(
    organizerInquirySchema.safeParse({
      ...inquiry,
      requestedDays: [packageOnly, emptyDay],
    }).success,
    false,
  );
  assert.equal(
    createBookingRequestSchema.safeParse({
      ...inquiry,
      requestedDays: [packageOnly, emptyDay],
    }).success,
    false,
  );
  assert.equal(
    bookingDraftFieldsSchema.safeParse({
      requestedDays: [{ ...emptyDay, eventDayId: ids.first }],
    }).success,
    true,
  );
});

test("submitted days reject missing, impossible, flexible, duplicate and legacy inputs", () => {
  for (const invalid of [
    [],
    [{ ...days[0], date: "" }],
    [{ ...days[0], date: "2027-02-30" }],
    [{ ...days[0], date: undefined }],
    [days[0], { ...days[1], date: days[0].date }],
    [days[0], { ...days[1], eventDayId: days[0].eventDayId }],
    [
      {
        ...days[0],
        services: [{ serviceId: ids.service }, { serviceId: ids.service }],
      },
    ],
    [{ ...days[0], services: [{ customName: "DJ" }] }],
    [{ ...days[0], venueDetails: "outside" }],
  ]) {
    assert.equal(
      requestedDaysSchema.safeParse(invalid).success,
      false,
      JSON.stringify(invalid),
    );
  }

  for (const invalid of [
    { ...inquiry, requestedDays: undefined },
    { ...inquiry, dateFlexible: true },
    { ...inquiry, datePreference: "any weekend" },
    { ...inquiry, guestCount: 50 },
    { ...inquiry, packageId: ids.package },
    { ...inquiry, venueId: ids.venue },
    { ...inquiry, services: [] },
  ]) {
    assert.equal(
      organizerInquirySchema.safeParse(invalid).success,
      false,
      JSON.stringify(invalid),
    );
  }
});

test("draft day edits retain identity, selections, and sibling day", () => {
  const original = bookingDraftFieldsSchema.parse({ requestedDays: days });
  const patch = bookingDraftPatchSchema.parse({
    upsertDays: [{ eventDayId: ids.second, date: "2027-01-17" }],
  });
  const updated = applyBookingDraftPatch(original, patch);
  assert.deepEqual(
    updated.requestedDays?.find((day) => day.eventDayId === ids.second),
    { ...days[0], date: "2027-01-17" },
  );
  assert.deepEqual(
    updated.requestedDays?.find((day) => day.eventDayId === ids.first),
    days[1],
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({
      upsertDays: [
        { eventDayId: ids.first, date: "2027-01-18" },
        { eventDayId: ids.first, date: "2027-01-19" },
      ],
    }).success,
    false,
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({ removeDayIds: [ids.first, ids.first] })
      .success,
    false,
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({
      upsertDays: [{ eventDayId: ids.first, date: "2027-01-18" }],
      removeDayIds: [ids.first],
    }).success,
    false,
  );
});

test("draft adds use server-assigned IDs and reject edits to unknown days", () => {
  const draft = applyBookingDraftPatch(
    {},
    {
      upsertDays: [
        { date: "2027-01-15", guestCount: 30 },
        { date: "2027-01-16" },
      ],
    },
  );
  const [first, second] = draft.requestedDays ?? [];
  assert.ok(first && second);
  assert.notEqual(first.eventDayId, second.eventDayId);
  assert.deepEqual(
    applyBookingDraftPatch(draft, {
      upsertDays: [{ eventDayId: first.eventDayId, date: "2027-01-17" }],
    }).requestedDays,
    [{ ...first, date: "2027-01-17" }, second],
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({ upsertDays: [{ guestCount: 30 }] })
      .success,
    false,
  );
  assert.throws(
    () =>
      applyBookingDraftPatch(draft, {
        upsertDays: [{ eventDayId: ids.first, date: "2027-01-18" }],
      }),
    /Choose a day on the current draft/,
  );
});

const baseDay = {
  date: "2027-01-15",
  startsAt: null,
  endsAt: null,
  guestCount: 30,
  venueId: null,
  packageId: null,
  setup: null,
  notes: null,
  services: [],
};

const workflow = (action: unknown) =>
  saveInquiryWorkflowSchema.safeParse({
    requestId: ids.request,
    expectedRevision: 0,
    action,
  });

test("workflow actions use event day IDs, specific dates and valid clocks", () => {
  const selectedDay = { ...baseDay, packageId: ids.package };
  const overnight = {
    startsAt: "2027-01-15T20:00:00+08:00",
    endsAt: "2027-01-16T01:00:00+08:00",
  };
  assert.equal(
    saveRequestedDayTimesSchema.safeParse({
      ...overnight,
      expectedUpdatedAt: "2027-01-01T00:00:00.000Z",
    }).success,
    true,
  );
  assert.equal(
    workflow({
      kind: "record_check",
      eventDayId: ids.first,
      group: "date_and_crew",
      status: "works",
      note: null,
    }).success,
    true,
  );
  assert.equal(
    workflow({ kind: "save_day", eventDayId: ids.first, day: baseDay }).success,
    false,
  );
  assert.equal(
    workflow({ kind: "save_day", eventDayId: ids.first, day: selectedDay })
      .success,
    true,
  );
  assert.equal(
    workflow({
      kind: "move_day",
      eventDayId: ids.first,
      day: { ...selectedDay, ...overnight },
      checks: { date_and_crew: { status: "works", note: null } },
    }).success,
    true,
  );
  assert.equal(
    workflow({
      kind: "move_day",
      eventDayId: ids.first,
      day: selectedDay,
      checks: { date_and_crew: { status: "works", note: null } },
    }).success,
    false,
  );
  assert.equal(
    workflow({
      kind: "record_check",
      dayId: ids.first,
      group: "date_and_crew",
      status: "works",
      note: null,
    }).success,
    false,
  );
  assert.equal(
    workflow({
      kind: "record_check",
      eventDayId: ids.first,
      group: "budget",
      status: "works",
      note: null,
    }).success,
    false,
  );
  assert.equal(
    workflow({ kind: "set_date_options", datesAreAlternatives: true }).success,
    false,
  );
  assert.equal(
    workflow({
      kind: "save_day",
      eventDayId: ids.first,
      day: { ...selectedDay, startsAt: "25:99" },
    }).success,
    false,
  );
});

test("planning checks depend only on the selected day", () => {
  assert.equal(inquiryPlanningScope(baseDay).available, false);
  assert.equal(
    inquiryPlanningScope({ ...baseDay, venueId: ids.venue }).available,
    true,
  );
  assert.deepEqual(applicableInquiryDayChecks(baseDay), ["date_and_crew"]);
  assert.deepEqual(
    applicableInquiryDayChecks({
      ...baseDay,
      venueId: ids.venue,
      services: [{ serviceId: ids.service }],
    }),
    ["date_and_crew", "venue_and_setup", "services"],
  );
  assert.deepEqual(applicableInquiryDayChecks(baseDay), ["date_and_crew"]);
});

test("a confirmed Friday leaves a requested Saturday editable", () => {
  const partial = {
    status: "accepted",
    salesMilestone: "booking_confirmed",
    eventDays: [{ status: "scheduled" }, { status: "requested" }],
  } as const;
  assert.equal(inquiryTerminalState(partial), null);
  assert.equal(
    inquiryTerminalState({
      ...partial,
      eventDays: [{ status: "scheduled" }, { status: "scheduled" }],
    }),
    "confirmed",
  );
});

const item = {
  id: ids.first,
  type: "service",
  packageId: null,
  venueId: null,
  serviceId: ids.service,
  name: "DJ",
  description: null,
  fixedPriceMinor: 500000,
  includedHours: 4,
  hourlyRateMinor: 50000,
  totalHours: 6,
  sortOrder: 0,
};

const quoteDraft = {
  eventDayId: ids.first,
  expectedScopeRevision: "a".repeat(64),
  expectedPricingRevision: "a".repeat(64),
  expectedDayUpdatedAt: "2027-01-01T00:00:00.000Z",
  currentOffer: null,
  expectedDraftRevision: null,
  terms: null,
  revisionReason: null,
  items: [item],
};

test("daily quotation items validate references and whole centavo amounts", () => {
  assert.equal(quotationItemInputSchema.safeParse(item).success, true);
  assert.equal(
    quotationItemSchema.safeParse({ ...item, amountMinor: 600000 }).success,
    true,
  );
  assert.equal(
    quotationItemInputSchema.safeParse({ ...item, packageId: ids.package })
      .success,
    false,
  );
  assert.equal(
    quotationItemInputSchema.safeParse({ ...item, serviceId: null }).success,
    false,
  );
  assert.equal(
    quotationItemInputSchema.safeParse({ ...item, fixedPriceMinor: 1.5 })
      .success,
    false,
  );
  assert.equal(
    quotationItemInputSchema.safeParse({ ...item, fixedPriceMinor: -1 })
      .success,
    false,
  );
});

test("send and keep require distinct pending review IDs; confirmation targets one quote and day", () => {
  const send = {
    ...quoteDraft,
    requestId: ids.request,
    expectedPendingReviewIds: [ids.review],
  };
  const keep = {
    eventDayId: ids.first,
    quotationId: ids.quote,
    expectedQuotationUpdatedAt: "2027-01-01T00:00:00.000Z",
    expectedPendingReviewIds: [ids.review],
  };
  assert.equal(saveQuotationDraftSchema.safeParse(quoteDraft).success, true);
  assert.equal(
    saveQuotationDraftSchema.safeParse({
      ...quoteDraft,
      expectedPendingReviewIds: [ids.review],
    }).success,
    false,
  );
  assert.equal(sendQuotationSchema.safeParse(send).success, true);
  assert.equal(keepQuotationSchema.safeParse(keep).success, true);

  for (const schemaAndInput of [
    [sendQuotationSchema, send],
    [keepQuotationSchema, keep],
  ] as const) {
    const [schema, input] = schemaAndInput;
    assert.equal(
      schema.safeParse({ ...input, expectedPendingReviewIds: undefined })
        .success,
      false,
    );
    assert.equal(
      schema.safeParse({
        ...input,
        expectedPendingReviewIds: [ids.review, ids.review],
      }).success,
      false,
    );
    assert.equal(
      schema.safeParse({ ...input, expectedPendingReviewIds: ["invalid"] })
        .success,
      false,
    );
  }

  assert.equal(
    confirmInquirySchema.safeParse({
      eventDayId: ids.first,
      quotationId: ids.quote,
    }).success,
    true,
  );
  assert.equal(
    confirmInquirySchema.safeParse({ quotationId: ids.quote }).success,
    false,
  );
  assert.equal(
    confirmInquirySchema.safeParse({
      eventDayId: ids.first,
      quotationId: ids.quote,
      budgetRevision: "a".repeat(64),
    }).success,
    false,
  );
});

test("public quotation excludes private review snapshots and organizer comparison scopes reviews", () => {
  const at = "2027-01-01T00:00:00.000Z";
  const quotation = {
    id: ids.quote,
    eventDayId: ids.first,
    version: 1,
    currency: "PHP",
    status: "sent",
    terms: null,
    previousQuotationId: null,
    revisionReason: null,
    createdAt: at,
    updatedAt: at,
    sentAt: at,
    supersededAt: null,
    items: [{ ...item, amountMinor: 600000 }],
    totalAmountMinor: 600000,
  };
  const review = {
    id: ids.review,
    quotationId: ids.quote,
    changeType: "venue",
    previousSnapshot: { venueId: ids.venue },
    currentSnapshot: { venueId: null },
    status: "pending",
    changedBy: ids.first,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: at,
  };
  assert.equal(quotationSchema.safeParse(quotation).success, true);
  assert.equal(
    quotationSchema.safeParse({ ...quotation, reviews: [review] }).success,
    false,
  );
  assert.equal(
    organizerQuotationComparisonSchema.safeParse({
      eventDayId: ids.first,
      quotation,
      reviews: [review],
    }).success,
    true,
  );
  assert.equal(
    organizerQuotationComparisonSchema.safeParse({
      eventDayId: ids.second,
      quotation,
      reviews: [review],
    }).success,
    false,
  );
  assert.equal(
    organizerQuotationComparisonSchema.safeParse({
      eventDayId: ids.first,
      quotation,
      reviews: [{ ...review, quotationId: ids.second }],
    }).success,
    false,
  );
  assert.equal(
    quotationHistorySchema.safeParse({
      eventDayId: ids.second,
      quotations: [quotation],
      currentOffer: quotation,
      nextCursor: null,
    }).success,
    false,
  );
  const pending = {
    eventDayId: ids.first,
    currentQuote: quotation,
    canConfirm: false,
    readOnly: false,
    brief: null,
    blockers: [{ kind: "review", message: "Review the venue change" }],
  };
  assert.equal(confirmationStateSchema.safeParse(pending).success, true);
  assert.equal(
    confirmationStateSchema.safeParse({ ...pending, canConfirm: true }).success,
    false,
  );
});

test("quotation notifications and Realtime messages carry the selected day", () => {
  const payload = {
    bookingRequestId: ids.request,
    conversationId: ids.request,
    eventDayId: ids.first,
    quotationId: ids.quote,
    version: 1,
  };
  assert.equal(
    notificationContentSchema.safeParse({ type: "quotation_sent", payload })
      .success,
    true,
  );
  assert.equal(
    notificationContentSchema.safeParse({
      type: "quotation_sent",
      payload: { ...payload, bookingReference: "legacy" },
    }).success,
    false,
  );
  const event = {
    type: "conversation_message_added",
    delivery: "inline",
    conversationId: payload.conversationId,
    message: {
      id: ids.review,
      body: "A quotation is ready for your review.",
      images: [],
      processing: null,
      quotationId: ids.quote,
      eventDayId: ids.first,
      replyToMessageId: null,
      senderId: ids.request,
      senderRole: "admin",
      senderName: "Organizer",
      createdAt: "2027-01-01T00:00:00.000Z",
      readAt: null,
    },
  };
  assert.equal(conversationMessageAddedSchema.safeParse(event).success, true);
  assert.equal(
    conversationMessageAddedSchema.safeParse({
      ...event,
      message: { ...event.message, eventDayId: undefined },
    }).success,
    false,
  );
});

test("organizer quotation review snapshots render as an OpenAPI object", () => {
  const app = new OpenAPIHono();
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/quotation-comparison",
    responses: {
      200: {
        description: "Quotation comparison",
        content: {
          "application/json": { schema: organizerQuotationComparisonSchema },
        },
      },
    },
  });
  const document = app.getOpenAPIDocument({
    openapi: "3.0.0",
    info: { title: "Contract regression", version: "1" },
  });
  const response =
    document.paths?.["/quotation-comparison"]?.get?.responses?.[200];
  assert.ok(response && "content" in response);
  assert.match(
    JSON.stringify(response.content),
    /"previousSnapshot":\{"type":"object"/,
  );
  assert.match(
    JSON.stringify(response.content),
    /"currentSnapshot":\{"type":"object"/,
  );
});
