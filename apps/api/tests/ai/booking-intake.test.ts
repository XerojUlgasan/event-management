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
import { inquiryFixture } from "./booking-fixtures.js";

const contact = {
  eventType: "Anniversary",
  timeZone: "Asia/Manila",
  contactName: "Test Customer",
  phoneNumber: "09123456789",
};

test("only draft details accept partial contact and unfinished date intent", () => {
  const draft = assistantDraftDetailsSchema.parse({
    contact: { name: contact.contactName },
    dateIntent: "multi_day",
  });
  assert.equal(inquiryDetailsSchema.safeParse(draft).success, false);
  const submitted = JSON.parse(inquiryFixture());

  for (const malformed of [
    { contact: draft.contact },
    { contact: { name: "Test", phoneNumber: "123" } },
    { dateIntent: draft.dateIntent },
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

test("date intent survives unrelated turns and clears on completion or flexibility", () => {
  const first = applyBookingDraftPatch(
    {},
    {
      dateIntent: "multi_day",
      requestedDates: ["2099-07-13"],
    },
  );
  const continued = applyBookingDraftPatch(first, { guestCount: 25 });
  assert.equal(continued.dateIntent, "multi_day");
  assert.deepEqual(continued.requestedDates, first.requestedDates);

  const complete = applyBookingDraftPatch(continued, {
    requestedDates: ["2099-07-13", "2099-07-11"],
  });
  assert.equal(complete.dateIntent, undefined);
  assert.deepEqual(complete.requestedDates, ["2099-07-11", "2099-07-13"]);

  const flexible = applyBookingDraftPatch(continued, {
    dateFlexible: true,
    datePreference: "Weekend in July",
  });
  assert.equal(flexible.dateIntent, undefined);
  assert.equal(flexible.requestedDates, undefined);
  assert.equal(flexible.datePreference, "Weekend in July");
  const specific = applyBookingDraftPatch(flexible, {
    requestedDates: ["2099-07-11"],
  });
  assert.equal(specific.dateFlexible, false);
  assert.equal(specific.datePreference, undefined);
  assert.deepEqual(specific.requestedDates, ["2099-07-11"]);
});

test("reviews derive duration solely from selected event days", () => {
  const review = (dates: string[], dateFlexible = false) =>
    bookingReviewBody(
      { ...contact, requestedDates: dates, dateFlexible },
      {
        selectedPackage: null,
        requestedServices: [],
        exceedsGuestCapacity: false,
      },
      false,
      bookingReviewPresets.en,
    );

  assert.doesNotMatch(review([]), /Duration|Flexible|Requested dates/);
  assert.match(review([], true), /Flexible/);
  assert.doesNotMatch(review([], true), /Duration/);
  assert.match(review(["2099-07-11"]), /One day/);
  assert.match(review(["2099-07-11", "2099-07-13"]), /Multiple days/);
});

test("storefront validates structured service requests, notes and duplicate identities", () => {
  const serviceId = randomUUID();
  const input = {
    ...contact,
    submissionKey: randomUUID(),
    venueDetails: "Garden",
  };
  const services = [
    { serviceId, requestedHours: 3, notes: "White flowers" },
    { customName: "Host", requestedHours: 1.5, notes: "Bilingual" },
  ];
  assert.deepEqual(
    organizerInquirySchema.parse({ ...input, services }).services,
    services,
  );

  for (const invalid of [
    [{ serviceId, customName: "Host" }],
    [{ serviceId, requestedHours: 0.5 }],
    [{ notes: "Missing a service" }],
    [{ customName: "Host" }, { customName: " host " }],
    [{ serviceId }, { serviceId: serviceId.toUpperCase() }],
  ])
    assert.equal(
      organizerInquirySchema.safeParse({ ...input, services: invalid }).success,
      false,
    );

  assert.equal(
    bookingDraftPatchSchema.safeParse({
      upsertServices: [{ customName: "Host" }, { customName: "HOST" }],
    }).success,
    false,
  );
});
