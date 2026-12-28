import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  applyBookingDraftPatch,
  bookingDraftPatchSchema,
} from "@event-management/contracts/booking-draft";
import {
  bookingReviewBody,
  bookingReviewPresets,
  bookingRequestReceipt,
} from "../../src/services/booking-requests/booking-chat-messages.js";

const contact = {
  eventType: "Wedding",
  timeZone: "Asia/Manila",
  contactName: "Customer",
  phoneNumber: "09123456789",
};

test("day correction retains identity and distinct selections for review", () => {
  const serviceId = randomUUID();
  const initial = applyBookingDraftPatch(contact, {
    upsertDays: [
      {
        date: "2099-07-12",
        guestCount: 40,
        services: [{ serviceId, requestedHours: 2 }],
      },
      { date: "2099-07-11", guestCount: 80 },
    ],
  });

  const day = initial.requestedDays!.find(
    ({ guestCount }) => guestCount === 40,
  )!;

  const edited = applyBookingDraftPatch(initial, {
    upsertDays: [{ eventDayId: day.eventDayId, date: "2099-07-13" }],
  });

  const retained = edited.requestedDays!.find(
    ({ eventDayId }) => eventDayId === day.eventDayId,
  )!;

  assert.equal(retained.date, "2099-07-13");
  assert.equal(retained.guestCount, 40);
  assert.equal(retained.services?.[0]?.serviceId, serviceId);

  const resolved = {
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
    days: edited.requestedDays!.map((entry) => ({
      ...entry,
      guestCount: entry.guestCount ?? null,
      endsAt: null,
      venueId: null,
      venueMinutes: null,
      packageAddons: [],
      services: [],
      selectedPackage: null,
      selectedVenue: null,
      venueCapacity: null,
      selectedServices: (entry.services ?? []).map((service) => ({
        ...service,
        name: "DJ",
        revision: "r",
        catalogPricing: {
          pricingMode: "fixed" as const,
          basePriceMinor: "100000",
          rateUnit: null,
          minimumPax: null,
          includedPax: null,
          includedMinutes: null,
          extraPaxRateMinor: null,
          extraHourRateMinor: null,
        },
      })),
    })),
  };

  const body = bookingReviewBody(
    edited,
    resolved,
    false,
    bookingReviewPresets.en,
  );
  assert.match(body, /2099\\-07\\-13/);
  assert.match(body, /40/);
  assert.match(body, /DJ/);
  assert.match(body, /2099\\-07\\-11/);
  assert.match(body, /80/);
  assert.doesNotMatch(body, /BR-/);
  assert.doesNotMatch(
    bookingRequestReceipt({ style: "en" }),
    /BR-|\[\[reference\]\]/,
  );
});

test("tool extension keeps patch refinements and rejects flexible or custom selections", () => {
  const schema = bookingDraftPatchSchema.safeExtend({
    discard: z.boolean().optional(),
  });
  const id = randomUUID();
  assert.equal(
    schema.safeParse({ upsertDays: [{ eventDayId: id }], removeDayIds: [id] })
      .success,
    false,
  );
  assert.equal(schema.safeParse({ upsertDays: [{}] }).success, false);
  assert.equal(schema.safeParse({ dateFlexible: true }).success, false);
  assert.equal(
    schema.safeParse({
      upsertDays: [{ date: "2099-07-11", services: [{ customName: "host" }] }],
    }).success,
    false,
  );
});
