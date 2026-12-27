import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  applyBookingDraftPatch,
  assistantDraftDetailsSchema,
  bookingDraftPatchSchema,
} from "@event-management/contracts/booking-draft";
import {
  inquiryDetailsSchema,
  organizerInquirySchema,
} from "@event-management/contracts/organizer-inquiry";
import {
  bookingReviewBody,
  bookingReviewPresets,
} from "../../src/services/booking-requests/booking-chat-messages.js";
import type { resolveBookingDraft } from "../../src/services/booking-requests/resolve-booking-draft.js";

const contact = {
  eventType: "Anniversary",
  timeZone: "Asia/Manila",
  contactName: "Test Customer",
  phoneNumber: "09123456789",
};

test("only draft details accept partial contact and retired booking-wide details are rejected", () => {
  const draft = assistantDraftDetailsSchema.parse({
    contact: { name: contact.contactName },
  });
  assert.equal(inquiryDetailsSchema.safeParse(draft).success, false);
  const submitted = {
    contact: { name: contact.contactName, phoneNumber: contact.phoneNumber },
    notes: null,
    budget: null,
  };

  for (const malformed of [
    { contact: draft.contact },
    { contact: { name: "Test", phoneNumber: "123" } },
    { dateIntent: "multi_day" },
    { guestCount: -1 },
    { services: [] },
    { venueDetails: "Test garden" },
    { submissionKey: randomUUID() },
  ])
    assert.equal(
      inquiryDetailsSchema.safeParse({ ...submitted, ...malformed }).success,
      false,
    );
});

test("draft day edits retain identity and selections across unrelated turns", () => {
  const serviceId = randomUUID();
  const first = applyBookingDraftPatch(
    {},
    {
      upsertDays: [
        { date: "2099-07-13", guestCount: 25, services: [{ serviceId }] },
      ],
    },
  );
  const day = first.requestedDays![0];
  const continued = applyBookingDraftPatch(first, { budget: "100000" });
  const edited = applyBookingDraftPatch(continued, {
    upsertDays: [{ eventDayId: day.eventDayId, date: "2099-07-11" }],
  });
  assert.deepEqual(edited.requestedDays, [{ ...day, date: "2099-07-11" }]);
  assert.throws(() =>
    applyBookingDraftPatch(edited, {
      upsertDays: [{ eventDayId: randomUUID(), date: "2099-07-12" }],
    }),
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({ upsertDays: [{}] }).success,
    false,
  );
  assert.equal(
    bookingDraftPatchSchema.safeParse({ dateFlexible: true }).success,
    false,
  );
});

test("reviews show each dated day's own guest count", () => {
  const first = {
    eventDayId: randomUUID(),
    date: "2099-07-11",
    guestCount: 25,
    endsAt: null,
    venueId: null,
    venueMinutes: null,
    packageAddons: [],
    services: [],
    selectedPackage: null,
    selectedVenue: null,
    venueCapacity: null,
    selectedServices: [],
  };
  const second = {
    ...first,
    eventDayId: randomUUID(),
    date: "2099-07-13",
    guestCount: 70,
  };
  const resolved: Awaited<ReturnType<typeof resolveBookingDraft>> = {
    days: [first, second],
    organizer: undefined,
    normalizedDays: [],
    venues: new Map(),
    invalidChoices: [],
    catalogFingerprint: "fixture",
    warnings: [],
    missingFields: [],
    unavailableListingIds: [],
    createInput: null,
    inquiryInput: null,
  };

  const body = bookingReviewBody(
    {
      ...contact,
      requestedDays: [first, second].map(
        ({ eventDayId, date, guestCount }) => ({
          eventDayId,
          date,
          guestCount,
        }),
      ),
    },
    resolved,
    false,
    bookingReviewPresets.en,
  );

  assert.match(
    body,
    /2099\\-07\\-11[\s\S]*Guest count\*\* · 25[\s\S]*2099\\-07\\-13[\s\S]*Guest count\*\* · 70/,
  );
  assert.match(body, /Should I send this request/);
});

test("storefront requires dated days and unique catalog services within each day", () => {
  const serviceId = randomUUID();
  const input = { ...contact, submissionKey: randomUUID() };
  const day = {
    date: "2099-07-11",
    services: [{ serviceId, requestedHours: 3, notes: "White flowers" }],
  };
  assert.equal(
    organizerInquirySchema.safeParse({
      ...input,
      requestedDays: [day, { ...day, date: "2099-07-13" }],
    }).success,
    true,
  );

  for (const requestedDays of [
    [],
    [{ services: [] }],
    [
      {
        ...day,
        services: [{ serviceId }, { serviceId: serviceId.toUpperCase() }],
      },
    ],
    [{ ...day, services: [{ customName: "Host" }] }],
    [day, day],
  ])
    assert.equal(
      organizerInquirySchema.safeParse({ ...input, requestedDays }).success,
      false,
    );

  assert.equal(
    organizerInquirySchema.safeParse({
      ...input,
      requestedDays: [day],
      venueDetails: "Garden",
    }).success,
    false,
  );
});
