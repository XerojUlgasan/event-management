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
  createVenueBookingRequestSchema,
  committedVenueDaySchema,
  authorizedBookingEventDaySchema,
  bookingEventDaySchema,
  customerVenueSchema,
  dayChangeDetailSchema,
  dayChangeDecisionSchema,
  dayChangeProposalSchema,
  dayChangeRequestQuerySchema,
  dayChangeSummarySchema,
  draftVenueChoiceSchema,
  existingDayChangeInputSchema,
  inquiryTerminalState,
  organizerVenueInquirySchema,
  requestedVenueChangeSchema,
  saveRequestedDayTimesSchema,
  venueChoiceSchema,
} from "@event-management/contracts/booking-requests";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import {
  confirmationStateSchema,
  confirmInquirySchema,
} from "@event-management/contracts/inquiry-confirmation";
import {
  inquiryPlanningScope,
  eventDayVenuePlanSchema,
  saveInquiryWorkflowSchema,
} from "@event-management/contracts/inquiry-workflow";
import {
  keepQuotationSchema,
  bookingQuotationSchema,
  organizerQuotationComparisonSchema,
  quotationHistorySchema,
  quotationItemInputSchema,
  quotationItemSchema,
  quotationSchema,
  quotationVenueSnapshotSchema,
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

test("venue and scheduled proposal contracts reject contradictory and server-owned fields", () => {
  assert.equal(
    existingDayChangeInputSchema.safeParse({
      kind: "cancel",
      proposedDate: null,
    }).success,
    true,
  );
  assert.equal(
    existingDayChangeInputSchema.safeParse({
      kind: "reschedule",
      proposedDate: "2027-01-16",
    }).success,
    true,
  );
  assert.equal(
    existingDayChangeInputSchema.safeParse({
      kind: "venue_change",
      payload: { venueKind: "help_requested" },
    }).success,
    false,
  );
  assert.equal(
    draftVenueChoiceSchema.safeParse({
      venueKind: "customer_provided",
      customerVenue: { name: "" },
    }).success,
    true,
  );
  assert.equal(
    requestedVenueChangeSchema.safeParse({
      kind: "venue_change",
      expectedUpdatedAt: "2027-01-01T00:00:00Z",
      payload: { venueKind: "help_requested" },
    }).success,
    true,
  );
  assert.deepEqual(
    customerVenueSchema.parse({
      name: " Hotel ",
      address: " Road ",
      instructions: "  ",
    }),
    { name: "Hotel", address: "Road", instructions: null },
  );
  assert.equal(
    customerVenueSchema.safeParse({ name: " ", address: "Road" }).success,
    false,
  );
  assert.equal(
    venueChoiceSchema.safeParse({
      venueKind: "help_requested",
      venueId: null,
      customerVenue: { name: "Hotel", address: "Road" },
    }).success,
    false,
  );
  assert.equal(
    dayChangeProposalSchema.safeParse({
      kind: "venue_change",
      payload: {
        venueKind: "catalog",
        venueId: ids.venue,
        display: { name: "Hall" },
      },
    }).success,
    false,
  );
  assert.equal(
    dayChangeProposalSchema.safeParse({
      kind: "venue_change",
      payload: { venueKind: "help_requested" },
    }).success,
    false,
  );
  assert.equal(
    dayChangeProposalSchema.safeParse({ kind: "cancel", payload: {} }).success,
    true,
  );
  assert.equal(
    dayChangeProposalSchema.safeParse({
      kind: "reschedule",
      payload: { proposedDate: "2027-01-16" },
    }).success,
    true,
  );
});

test("drafts preserve incomplete venue data; committed days require valid choices", () => {
  const fields = bookingDraftFieldsSchema.parse({
    requestedDays: [
      {
        eventDayId: ids.first,
        date: "2027-01-16",
        venueKind: "customer_provided",
        customerVenue: { name: "Hotel" },
      },
    ],
  });
  const result = applyBookingDraftPatch(fields, {
    upsertDays: [
      {
        eventDayId: ids.first,
        customerVenue: { name: "Hotel", address: "Road" },
      },
    ],
  });
  assert.equal(result.requestedDays?.[0].customerVenue?.address, "Road");
  const help = bookingDraftFieldsSchema.parse({
    requestedDays: [
      {
        eventDayId: ids.first,
        date: "2027-01-16",
        venueKind: "help_requested",
      },
    ],
  });
  assert.throws(
    () =>
      applyBookingDraftPatch(help, {
        upsertDays: [
          { eventDayId: ids.first, customerVenue: { name: "Hotel" } },
        ],
      }),
    /Venue details/,
  );
  assert.throws(
    () =>
      applyBookingDraftPatch(result, {
        upsertDays: [{ eventDayId: ids.first, venueId: ids.venue }],
      }),
    /Venue details/,
  );
  const partial = applyBookingDraftPatch(result, {
    upsertDays: [
      { eventDayId: ids.first, customerVenue: { address: "New Road" } },
    ],
  });
  assert.deepEqual(partial.requestedDays?.[0].customerVenue, {
    name: "Hotel",
    address: "New Road",
  });
  const catalog = bookingDraftFieldsSchema.parse({
    requestedDays: [
      {
        eventDayId: ids.first,
        date: "2027-01-16",
        venueKind: "separate",
        venueId: ids.venue,
        venueMinutes: 120,
      },
    ],
  });
  const switched = applyBookingDraftPatch(catalog, {
    upsertDays: [{ eventDayId: ids.first, venueKind: "help_requested" }],
  });
  assert.equal(switched.requestedDays?.[0].venueId, null);
  assert.equal(switched.requestedDays?.[0].venueMinutes, undefined);
  assert.equal(
    committedVenueDaySchema.safeParse({
      date: "2027-01-16",
      venueKind: "customer_provided",
      venueId: null,
      customerVenue: { name: "Hotel" },
    }).success,
    false,
  );
  assert.equal(
    committedVenueDaySchema.safeParse({
      date: "2027-01-16",
      venueKind: "help_requested",
      venueId: null,
      packageId: ids.package,
      venueMinutes: 10,
    }).success,
    false,
  );
  assert.equal(
    committedVenueDaySchema.safeParse({
      date: "2027-01-16",
      venueKind: "customer_provided",
      venueId: null,
      packageId: ids.package,
      customerVenue: { name: " Hotel ", address: " Road " },
    }).success,
    true,
  );
});

test("request detail contract separates private payload from summary and quote snapshots", () => {
  assert.deepEqual(
    bookingEventDaySchema.shape.customerVenue.parse({
      name: "Hotel",
      address: "Road",
      instructions: null,
    }),
    { name: "Hotel", address: "Road", instructions: null },
  );
  assert.equal(
    bookingEventDaySchema.shape.venueKind.parse("help_requested"),
    "help_requested",
  );
  assert.equal(
    bookingEventDaySchema.shape.services.element.shape.serviceLineId.parse(
      ids.service,
    ),
    ids.service,
  );
  const quoteVenue = bookingQuotationSchema.shape.days.element.shape.venue;
  assert.deepEqual(
    quoteVenue.parse({
      venueKind: "customer_provided",
      venueName: "Hotel",
      address: "Road",
    }),
    { venueKind: "customer_provided", venueName: "Hotel", address: "Road" },
  );
  assert.equal(
    quoteVenue.safeParse({
      venueKind: "customer_provided",
      venueName: "Hotel",
      address: "Road",
      instructions: "private",
    }).success,
    false,
  );
  assert.equal(
    authorizedBookingEventDaySchema.shape.services.element.shape.serviceLineId.safeParse(
      ids.first,
    ).success,
    true,
  );
  assert.equal(
    authorizedBookingEventDaySchema.shape.services.element.shape.serviceLineId.safeParse(
      undefined,
    ).success,
    false,
  );
  const summary = {
    id: ids.request,
    bookingId: ids.first,
    eventDayId: ids.second,
    customerName: "Customer",
    eventType: null,
    date: "2027-01-16",
    startsAt: null,
    endsAt: null,
    timeZone: "Asia/Manila",
    kind: "venue_change",
    proposedDate: null,
    status: "pending",
    declineReason: null,
    replacementDayId: null,
    createdAt: "2027-01-01T00:00:00Z",
    decidedAt: null,
  };
  const payload = {
    venueKind: "customer_provided",
    customerVenue: { name: "Hotel", address: "Road" },
    display: {
      before: {
        venueKind: "help_requested",
        venueId: null,
        name: null,
        customerVenue: null,
      },
      after: {
        venueKind: "customer_provided",
        venueId: null,
        name: "Hotel",
        customerVenue: { name: "Hotel", address: "Road" },
      },
    },
  };
  assert.equal(dayChangeSummarySchema.safeParse(summary).success, true);
  assert.equal(
    dayChangeSummarySchema.safeParse({ ...summary, payload }).success,
    false,
  );
  assert.equal(
    dayChangeDetailSchema.safeParse({ ...summary, payload }).success,
    true,
  );
  assert.equal(
    dayChangeDetailSchema.safeParse({
      ...summary,
      payload: { ...payload, display: { name: "Hotel" } },
    }).success,
    false,
  );
  assert.equal(
    dayChangeDetailSchema.safeParse({
      ...summary,
      kind: "service_change",
      payload: {
        changes: [{ op: "remove", serviceLineId: ids.service }],
        display: {
          changes: [{ name: "DJ", before: { requestedHours: 2 }, after: null }],
        },
      },
    }).success,
    true,
  );
  const serviceDetail = {
    ...summary,
    kind: "service_change",
    payload: {
      changes: [{ op: "remove", serviceLineId: ids.service }],
      display: {
        changes: [
          {
            name: "DJ",
            before: {
              addonQuantities: [
                { addonId: "lights", quantity: 2, name: "Lights" },
              ],
            },
            after: { addonQuantities: [] },
          },
        ],
      },
    },
  };
  assert.equal(dayChangeDetailSchema.safeParse(serviceDetail).success, true);
  assert.equal(dayChangeSummarySchema.safeParse(serviceDetail).success, false);
  assert.equal(
    dayChangeDetailSchema.safeParse({
      ...serviceDetail,
      payload: {
        ...serviceDetail.payload,
        display: {
          changes: [
            {
              name: "DJ",
              before: { addonQuantities: [{ addonId: "lights", quantity: 2 }] },
              after: null,
            },
          ],
        },
      },
    }).success,
    false,
  );
  assert.equal(
    dayChangeRequestQuerySchema.safeParse({ requestId: ids.request }).success,
    true,
  );
  assert.equal(
    dayChangeRequestQuerySchema.safeParse({ requestId: "invalid" }).success,
    false,
  );
  assert.equal(
    quotationVenueSnapshotSchema.safeParse({
      venueKind: "customer_provided",
      venueName: "Hotel",
      address: "Road",
      instructions: "private",
    }).success,
    false,
  );
});

test("service proposals reject empty changes and duplicate targets", () => {
  const proposal = (changes: unknown[]) =>
    dayChangeProposalSchema.safeParse({
      kind: "service_change",
      payload: { changes },
    }).success;

  assert.equal(proposal([]), false);
  assert.equal(
    proposal([
      {
        op: "update",
        serviceLineId: ids.first,
        values: { requestedHours: undefined },
      },
    ]),
    false,
  );
  assert.equal(
    proposal([
      {
        op: "update",
        serviceLineId: ids.first,
        values: { addonQuantities: [] },
      },
    ]),
    true,
  );
  assert.equal(
    proposal([
      { op: "remove", serviceLineId: ids.first },
      { op: "update", serviceLineId: ids.first, values: { requestedPax: 10 } },
    ]),
    false,
  );
  assert.equal(
    proposal([
      { op: "add", catalogServiceId: ids.service, values: {} },
      { op: "add", catalogServiceId: ids.service, values: {} },
    ]),
    false,
  );
  assert.equal(
    proposal([{ op: "remove", serviceLineId: ids.first, display: {} }]),
    false,
  );
  assert.equal(
    proposal([
      {
        op: "add",
        catalogServiceId: ids.service,
        values: {
          addonQuantities: [{ addonId: "lights", quantity: 1, name: "Lights" }],
        },
      },
    ]),
    false,
  );
  assert.equal(
    dayChangeDecisionSchema.safeParse({
      decision: "decline",
      declineReason: "  ",
    }).success,
    false,
  );
  assert.deepEqual(
    dayChangeDecisionSchema.parse({
      decision: "decline",
      declineReason: "  No availability  ",
    }),
    { decision: "decline", declineReason: "No availability" },
  );
});

test("day change notifications accept new kinds without private venue data", () => {
  for (const kind of ["venue_change", "service_change"]) {
    const payload = {
      bookingRequestId: ids.request,
      organizerId: ids.first,
      kind,
      date: "2027-01-16",
      proposedDate: null,
    };
    assert.equal(
      notificationContentSchema.safeParse({
        type: "day_change_requested",
        payload,
      }).success,
      true,
    );
    assert.equal(
      notificationContentSchema.safeParse({
        type: "day_change_requested",
        payload: { ...payload, address: "private" },
      }).success,
      false,
    );
    const { organizerId: _organizerId, ...customerPayload } = payload;
    assert.equal(
      notificationContentSchema.safeParse({
        type: "day_change_declined",
        payload: { ...customerPayload, reason: "Unavailable" },
      }).success,
      true,
    );
    assert.equal(
      notificationContentSchema.safeParse({
        type: "event_day_updated",
        payload: {
          bookingRequestId: ids.request,
          eventDayId: ids.second,
          change: kind,
          date: payload.date,
          previousDate: null,
        },
      }).success,
      true,
    );
  }
});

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

test("venue intake preserves normalized choices and rejects duplicate days", () => {
  const venueInquiry = {
    ...inquiry,
    requestedDays: [
      {
        date: "2027-01-16",
        packageId: ids.package,
        venueKind: "customer_provided",
        venueId: null,
        customerVenue: {
          name: " Hotel ",
          address: " Road ",
          instructions: " ",
        },
      },
      {
        date: "2027-01-17",
        packageId: ids.package,
        venueKind: "help_requested",
        venueId: null,
      },
    ],
  };

  for (const schema of [
    createVenueBookingRequestSchema,
    organizerVenueInquirySchema,
  ]) {
    const result = schema.parse(venueInquiry);
    const first = result.requestedDays[0];
    assert.equal(first.venueKind, "customer_provided");

    if (first.venueKind !== "customer_provided")
      throw new Error("wrong venue kind");

    assert.deepEqual(first.customerVenue, {
      name: "Hotel",
      address: "Road",
      instructions: null,
    });
    assert.equal(
      schema.safeParse({
        ...venueInquiry,
        requestedDays: [
          venueInquiry.requestedDays[0],
          venueInquiry.requestedDays[0],
        ],
      }).success,
      false,
    );
  }

  assert.equal(
    createBookingRequestSchema.safeParse({
      ...venueInquiry,
      requestedDays: [venueInquiry.requestedDays[0], days[1]],
    }).success,
    true,
  );
  assert.equal(
    createBookingRequestSchema.safeParse({
      ...venueInquiry,
      requestedDays: [{ ...venueInquiry.requestedDays[0], venueId: ids.venue }],
    }).success,
    false,
  );
  assert.equal(
    createBookingRequestSchema.safeParse({
      ...venueInquiry,
      requestedDays: [{ ...venueInquiry.requestedDays[0], packageId: null }],
    }).success,
    false,
  );
});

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
      kind: "confirm_day",
      eventDayId: ids.first,
    }).success,
    true,
  );
  assert.equal(
    workflow({ kind: "save_day", eventDayId: ids.first, day: baseDay }).success,
    true,
  );
  assert.equal(
    workflow({
      kind: "move_day",
      eventDayId: ids.first,
      day: { ...baseDay, ...overnight },
    }).success,
    true,
  );
  assert.equal(
    workflow({
      kind: "move_day",
      eventDayId: ids.first,
      day: baseDay,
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
      day: { ...baseDay, startsAt: "25:99" },
    }).success,
    false,
  );
});

test("planning is available with a package, venue, or service", () => {
  const plan = {
    ...baseDay,
    venueKind: "customer_provided",
    customerVenue: { name: " Hotel ", address: " Road " },
  };
  const parsed = eventDayVenuePlanSchema.parse(plan);

  assert.equal(
    workflow({ kind: "save_day", eventDayId: ids.first, day: plan }).success,
    true,
  );
  assert.equal(
    workflow({
      kind: "save_day",
      eventDayId: ids.first,
      day: { ...plan, venueId: ids.venue },
    }).success,
    false,
  );
  assert.equal(parsed.venueKind, "customer_provided");

  if (parsed.venueKind !== "customer_provided")
    throw new Error("wrong venue kind");

  assert.deepEqual(parsed.customerVenue, {
    name: "Hotel",
    address: "Road",
    instructions: null,
  });
  assert.equal(
    eventDayVenuePlanSchema.safeParse({ ...plan, venueId: ids.venue }).success,
    false,
  );
  assert.equal(
    eventDayVenuePlanSchema.safeParse({ ...plan, venueMinutes: 30 }).success,
    false,
  );
  assert.equal(inquiryPlanningScope(baseDay).available, false);
  assert.equal(
    inquiryPlanningScope({ ...baseDay, venueId: ids.venue }).available,
    true,
  );
  assert.equal(
    inquiryPlanningScope({ ...baseDay, packageId: ids.package }).available,
    true,
  );
  assert.equal(
    inquiryPlanningScope({ ...baseDay, services: [{ serviceId: ids.service }] })
      .available,
    true,
  );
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
  totalHours: 6,
  sortOrder: 0,
};

const sentItem = {
  ...item,
  part: "base",
  addonId: null,
  quantity: 1,
  unitPriceMinor: 500000,
  amountMinor: 600000,
};

const quoteDraft = {
  eventDayId: ids.first,
  expectedScopeRevision: "a".repeat(64),
  expectedPricingRevision: "a".repeat(64),
  expectedDayUpdatedAt: "2027-01-01T00:00:00.000Z",
  currentOffer: null,
  expectedDraftRevision: null,
  revisionReason: null,
  items: [item],
  reviewed: true,
};

test("daily quotation items validate references and whole centavo amounts", () => {
  assert.equal(quotationItemInputSchema.safeParse(item).success, true);
  assert.equal(quotationItemSchema.safeParse(sentItem).success, true);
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

test("send and keep require distinct pending review IDs; confirmation targets the booking quotation", () => {
  const send = {
    requestId: ids.request,
    days: [
      {
        eventDayId: ids.first,
        expectedDraftRevision: ids.review,
        expectedPendingReviewIds: [ids.review],
      },
    ],
    expiryDays: null,
    downPayment: null,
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

  for (const expectedPendingReviewIds of [
    undefined,
    [ids.review, ids.review],
    ["invalid"],
  ]) {
    assert.equal(
      keepQuotationSchema.safeParse({ ...keep, expectedPendingReviewIds })
        .success,
      false,
    );
    assert.equal(
      sendQuotationSchema.safeParse({
        ...send,
        days: [{ ...send.days[0], expectedPendingReviewIds }],
      }).success,
      false,
    );
  }

  assert.equal(
    confirmInquirySchema.safeParse({
      eventDayId: ids.first,
      quotationId: ids.quote,
    }).success,
    false,
  );
  assert.equal(
    confirmInquirySchema.safeParse({ quotationId: ids.quote }).success,
    true,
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
    previousQuotationId: null,
    revisionReason: null,
    createdAt: at,
    updatedAt: at,
    sentAt: at,
    supersededAt: null,
    items: [sentItem],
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
  const {
    items: _items,
    eventDayId: _day,
    revisionReason: _reason,
    ...quoteHeader
  } = quotation;
  const currentQuotation = {
    ...quoteHeader,
    bookingRequestId: ids.request,
    expiredAt: null,
    days: [
      {
        ...quotation,
        eventDate: "2027-01-10",
        startsAt: null,
        endsAt: null,
        guestCount: null,
        setup: null,
      },
    ],
    downPaymentMinor: null,
    payment: {
      required: false,
      autoConfirm: false,
      appliedCreditMinor: 0,
      paidMinor: 0,
      dueMinor: 0,
      balanceMinor: 600000,
      excessMinor: 0,
      unappliedMinor: 0,
      canPay: false,
    },
    expiryDays: null,
    expiresAt: null,
    customerResponse: null,
    responseMessage: null,
    respondedAt: null,
    withdrawnAt: null,
    canRespond: true,
    canWithdraw: false,
  };
  const venue = {
    venueKind: "customer_provided" as const,
    venueName: "Hotel",
    address: "Road",
  };
  const withVenue = bookingQuotationSchema.parse({
    ...currentQuotation,
    days: [{ ...currentQuotation.days[0], venue }],
  });

  assert.deepEqual(withVenue.days[0].venue, venue);
  assert.equal(
    bookingQuotationSchema.safeParse({
      ...currentQuotation,
      days: [
        {
          ...currentQuotation.days[0],
          venue: { ...venue, instructions: "private" },
        },
      ],
    }).success,
    false,
  );
  const pending = {
    bookingRequestId: ids.request,
    timeZone: "Asia/Manila",
    currentQuotation,
    canConfirm: false,
    readOnly: false,
    confirmed: null,
    blockers: [
      {
        kind: "review",
        eventDayId: ids.first,
        message: "Review the venue change",
      },
    ],
  };
  assert.equal(confirmationStateSchema.safeParse(pending).success, true);
  assert.equal(
    confirmationStateSchema.safeParse({ ...pending, canConfirm: true }).success,
    false,
  );
});

test("quotation notifications and Realtime messages link to the booking offer", () => {
  const payload = {
    bookingRequestId: ids.request,
    conversationId: ids.request,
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
      message: { ...event.message, quotationId: undefined },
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
