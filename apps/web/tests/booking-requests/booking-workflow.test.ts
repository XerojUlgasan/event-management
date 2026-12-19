import assert from "node:assert/strict";
import test from "node:test";
import type { StorefrontListing } from "../../src/lib/data/salikha/storefront";
import { bookingDayEstimate } from "../../src/lib/services/booking-requests/booking-estimate";
import {
  bulkDayUpdate,
  datedDay,
  initialBookingProgress,
  replaceStartingSelection,
} from "../../src/lib/services/booking-requests/booking-workflow";
import { newInquiryDay } from "../../src/lib/services/salikha/storefront-intent";

const packageA = { id: "package-a", name: "Reception" };

const packageB = { id: "package-b", name: "Dinner" };

const serviceA = { id: "service-a", name: "Florals" };

const serviceB = { id: "service-b", name: "Photography" };

const venue = { id: "venue", name: "Pavilion" };

test("new dates inherit only the starting choice and changing it preserves customized days", () => {
  const first = {
    ...newInquiryDay(),
    date: "2099-08-18",
    selections: { package: packageA, venue, services: [] },
  };
  const progress = initialBookingProgress([first], "packages");
  const second = {
    ...datedDay("2099-08-19", progress),
    selections: { package: packageB, services: [serviceA] },
  };
  const last = datedDay("2099-08-21", progress);

  assert.equal(last.selections.venue, undefined);
  const result = replaceStartingSelection(
    [first, second, last],
    progress,
    "services",
    [serviceB],
  );
  assert.deepEqual(
    result.days.map((day) => day.id),
    [first.id, second.id, last.id],
  );
  assert.deepEqual(
    result.days.map((day) => day.selections.package?.id),
    [undefined, packageB.id, undefined],
  );
  assert.deepEqual(result.days[1].selections.services, [serviceA, serviceB]);
  assert.deepEqual(result.days[0].selections.venue, venue);
});

test("bulk extras protect replacements and keep matching service options", () => {
  const first = {
    ...newInquiryDay(),
    date: "2099-08-18",
    selections: {
      package: packageA,
      venue,
      services: [{ ...serviceA, requestedHours: "6" }, serviceB],
    },
  };
  const second = {
    ...newInquiryDay(),
    date: "2099-08-20",
    guestCount: "20",
    notes: "Keep this",
    selections: {
      package: packageB,
      services: [{ ...serviceA, requestedHours: "4" }],
    },
  };
  const progress = initialBookingProgress([first], "venues");
  const result = bulkDayUpdate([first, second], first, progress, "extras");
  assert.deepEqual(result.conflicts, [second]);
  assert.deepEqual(result.days[1].selections.services, [
    { ...serviceA, requestedHours: "4" },
    serviceB,
  ]);
  assert.equal(result.days[1].selections.package, packageA);
  assert.equal(result.days[1].notes, "Keep this");
  assert.equal(result.days[1].guestCount, "20");
  assert.equal(second.selections.package, packageB);
});

test("an estimate counts package inclusions once and prices excess service hours", () => {
  const items: StorefrontListing[] = [
    {
      ...packageA,
      slug: packageA.id,
      collection: "packages",
      pricePesos: 2_000,
    },
    { ...venue, slug: venue.id, collection: "venues", pricePesos: null },
    {
      ...serviceA,
      slug: serviceA.id,
      collection: "services",
      pricePesos: 500,
      includedHours: 2,
      hourlyRatePesos: 100,
    },
    {
      ...serviceB,
      slug: serviceB.id,
      collection: "services",
      pricePesos: 200,
      includedHours: 2,
      hourlyRatePesos: 50,
    },
  ];
  const day = {
    package: packageA,
    venue,
    services: [
      { ...serviceA, requestedHours: "6" },
      { ...serviceB, requestedHours: "4" },
    ],
  };

  const catalog = new Map(items.map((item) => [item.id, item]));

  const inclusion = new Map([[packageA.id, new Set([serviceA.id])]]);
  const known = bookingDayEstimate(day, catalog, inclusion);
  assert.equal(known.amount, 230_000);
  assert.equal(known.pending, true);
  assert.equal(known.lines[2].included, true);
  assert.equal(known.lines[2].amount, 0);
  assert.equal(known.lines[3].amount, 30_000);

  const unknown = bookingDayEstimate(day, catalog, new Map());
  assert.equal(unknown.amount, 200_000);
  assert.equal(unknown.lines[2].amount, null);
  assert.equal(unknown.lines[3].amount, null);
});
