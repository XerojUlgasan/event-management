import {
  bookingWizardDay,
  chooseInquiryPackage,
} from "../../src/components/booking-requests/booking-wizard-day";
import {
  newInquiryDay,
  inquiryFieldErrors,
  type InquiryDay,
} from "../../src/lib/services/salikha/storefront-intent";
import type { StorefrontListing } from "../../src/lib/data/salikha/storefront";
import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidPersonName,
  personNameValidationMessage,
  sanitizePersonNameInput,
} from "@event-management/contracts/person-name";
import {
  formatPhilippineMobileStorage,
  isValidPhilippineMobile,
  parsePhilippineMobileDigits,
  philippineMobileValidationMessage,
} from "@event-management/contracts/philippine-mobile";

test("person name validation allows expected characters", () => {
  assert.equal(sanitizePersonNameInput("Jane Doe3!"), "Jane Doe");
  assert.equal(isValidPersonName("Mary-Jane O'Connor"), true);
  assert.match(personNameValidationMessage("   "), /Enter a name/);
  assert.match(personNameValidationMessage("1234"), /letters/);
});

test("switching packages preserves entered attendance", () => {
  const first: StorefrontListing = {
    id: "first",
    slug: "first",
    name: "First",
    collection: "packages",
    maxGuests: 50,
  };
  const second: StorefrontListing = {
    id: "second",
    slug: "second",
    name: "Second",
    collection: "packages",
    maxGuests: 100,
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    guestCount: "60",
    selections: { package: { id: first.id, name: first.name }, services: [] },
  };
  const changed = chooseInquiryPackage(
    day,
    second,
    bookingWizardDay(day, [first, second]),
  );
  assert.equal(changed.guestCount, "60");
  assert.equal(
    chooseInquiryPackage(
      { ...day, guestCount: "" },
      second,
      bookingWizardDay(day, [first, second]),
    ).guestCount,
    "",
  );
});

test("switching packages retains selections for services included by both", () => {
  const first: StorefrontListing = {
    id: "first",
    slug: "first",
    name: "First",
    collection: "packages",
    includedServiceIds: ["catering"],
  };
  const second: StorefrontListing = { ...first, id: "second", slug: "second" };
  const day: InquiryDay = {
    ...newInquiryDay(),
    guestCount: "50",
    selections: {
      package: { id: first.id, name: first.name },
      services: [
        {
          id: "catering",
          name: "Catering",
          requestedPax: "80",
          addonQuantities: [{ addonId: "item", quantity: 2 }],
        },
      ],
    },
  };
  const changed = chooseInquiryPackage(
    day,
    second,
    bookingWizardDay(day, [first, second]),
  );
  assert.equal(changed.guestCount, "50");
  assert.equal(changed.selections.services[0]?.requestedPax, "80");
  assert.deepEqual(changed.selections.services[0]?.addonQuantities, [
    { addonId: "item", quantity: 2 },
  ]);
});

test("submission requires a positive whole guest count", () => {
  const fields = {
    eventType: "Wedding",
    contactName: "Alex",
    phoneNumber: "09123456789",
    budget: "",
    details: "",
    timeZone: "Asia/Manila",
  };
  const day = { ...newInquiryDay(), date: "2099-06-12" };

  for (const value of ["", "0", "1.5", "-1"]) {
    assert.ok(
      inquiryFieldErrors(fields, [{ ...day, guestCount: value }])[
        `guestCount-${day.id}`
      ],
    );
  }

  assert.equal(
    inquiryFieldErrors(fields, [{ ...day, guestCount: "60" }])[
      `guestCount-${day.id}`
    ],
    undefined,
  );
});

test("a venue that cannot fit attendance blocks the wizard", () => {
  const venue: StorefrontListing = {
    id: "venue",
    slug: "venue",
    name: "Venue",
    collection: "venues",
    maxGuests: 50,
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    guestCount: "60",
    selections: {
      venue: { id: venue.id, name: venue.name },
      venueKind: "separate",
      services: [],
    },
  };
  assert.match(bookingWizardDay(day, [venue]).error, /fits/);
  day.selections = { venueKind: "none", services: [] };
  assert.match(bookingWizardDay(day, [venue]).error, /Choose a package/);
});

test("philippine mobile validation enforces ten digits starting with 9", () => {
  assert.equal(parsePhilippineMobileDigits("+63 912 345 6789"), "9123456789");
  assert.equal(isValidPhilippineMobile("9123456789"), true);
  assert.match(philippineMobileValidationMessage("8123456789"), /start with 9/);
  assert.equal(formatPhilippineMobileStorage("9123456789"), "+63 912 345 6789");
});
test("defaults a service to the day's guests and accepts any larger count", () => {
  const dessert: StorefrontListing = {
    id: "dessert",
    slug: "dessert",
    collection: "services",
    name: "Dessert Bar",
    pricing: {
      pricingMode: "base_excess",
      basePriceMinor: 900000,
      includedPax: 100,
      includedMinutes: null,
      extraPaxRateMinor: 2000,
      extraHourRateMinor: null,
    },
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    date: "2099-06-12",
    startsAt: "2099-06-12T22:00:00+08:00",
    guestCount: "150",
    selections: { services: [{ id: dessert.id, name: dessert.name }] },
  };
  const valid = bookingWizardDay(day, [dessert]);
  assert.equal(valid.normalized.services[0].requestedPax, 150);
  assert.equal(valid.normalized.endsAt, null);
  assert.equal(valid.error, "");
  assert.equal(valid.estimate?.totalMinor, 1000000);

  day.selections.services[0].requestedPax = "1000";
  assert.equal(bookingWizardDay(day, [dessert]).error, "");
});

test("unpriced package guests stay in the request and out of the estimate", () => {
  const listing: StorefrontListing = {
    id: "package",
    slug: "reception",
    collection: "packages",
    name: "Reception",
    maxGuests: 50,
    pricePesos: 30000,
    durationMinutes: 300,
    packageAddons: [
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 100000 },
    ],
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    date: "2099-06-12",
    startsAt: "2099-06-12T22:00:00+08:00",
    guestCount: "65",
    selections: {
      package: { id: listing.id, name: listing.name },
      packageAddons: [{ addonId: "hour", quantity: 2 }],
      services: [],
    },
  };

  const result = bookingWizardDay(day, [listing]);

  assert.equal(result.error, "");
  assert.equal(result.normalized.guestCount, 65);
  assert.equal(result.normalized.endsAt, "2099-06-12T21:00:00.000Z");
  assert.equal(result.estimate?.totalMinor, 3200000);
  assert.equal(
    result.estimate?.lines.find(({ part }) => part === "guests")?.amountMinor,
    null,
  );
});

test("package service extras use the package amounts and rates", () => {
  const packageItem: StorefrontListing = {
    id: "package",
    slug: "package",
    name: "Package",
    collection: "packages",
    maxGuests: 50,
    pricePesos: 148000,
    packageAddons: [
      { id: "guest", label: "Guest", unit: "guest", priceMinor: 65000 },
    ],
    packageServices: [
      {
        serviceId: "booth",
        name: "Booth",
        slug: "booth",
        imageUrl: null,
        useStandaloneConfig: false,
        pricingMode: "base_excess",
        rateUnit: null,
        basePriceMinor: 400000,
        includedPax: 50,
        includedMinutes: 180,
        allowExtraGuests: true,
        extraPaxRateMinor: 5000,
        allowExtraHours: true,
        extraHourRateMinor: 120000,
        sortOrder: 0,
        standalone: {
          pricingMode: "base_excess",
          basePriceMinor: 400000,
          includedPax: 30,
          includedMinutes: 120,
          extraPaxRateMinor: 5000,
          extraHourRateMinor: 150000,
        },
      },
    ],
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    guestCount: "65",
    selections: {
      package: { id: "package", name: "Package" },
      services: [
        { id: "booth", name: "Booth", requestedPax: "60", requestedHours: "4" },
      ],
    },
  };
  const result = bookingWizardDay(day, [packageItem]);
  assert.equal(result.estimate?.totalMinor, 15945000);
  assert.equal(result.services[0].terms.includedPax, 50);
});

test("included service terms resolve for checked, own and rate-only packages", () => {
  const standalone = {
    pricingMode: "base_excess" as const,
    rateUnit: null,
    basePriceMinor: 2500000,
    includedPax: 50,
    includedMinutes: 300,
    extraPaxRateMinor: 10000,
    extraHourRateMinor: 1000000,
  };
  const base = {
    serviceId: "service",
    name: "Service",
    slug: "service",
    imageUrl: null,
    useStandaloneConfig: false,
    pricingMode: "base_excess" as const,
    rateUnit: null,
    basePriceMinor: 2500000,
    includedPax: 50,
    includedMinutes: 300,
    allowExtraGuests: true,
    extraPaxRateMinor: 50000,
    allowExtraHours: true,
    extraHourRateMinor: 1000000,
    sortOrder: 0,
    standalone,
  };
  const day: InquiryDay = {
    ...newInquiryDay(),
    guestCount: "60",
    selections: {
      package: { id: "package", name: "Package" },
      services: [
        {
          id: "service",
          name: "Service",
          requestedPax: "60",
          requestedHours: "7",
        },
      ],
    },
  };

  const listing = (row: typeof base): StorefrontListing => ({
    id: "package",
    slug: "package",
    name: "Package",
    collection: "packages",
    maxGuests: 60,
    pricePesos: 100000,
    packageServices: [row],
  });

  const own = bookingWizardDay(day, [listing(base)]);
  assert.equal(own.estimate?.totalMinor, 12500000);
  const checked = {
    ...base,
    useStandaloneConfig: true,
    pricingMode: null,
    basePriceMinor: null,
    includedPax: null,
    includedMinutes: null,
    allowExtraGuests: false,
    extraPaxRateMinor: null,
    allowExtraHours: false,
    extraHourRateMinor: null,
  };
  const followed = bookingWizardDay(day, [
    listing(checked as unknown as typeof base),
  ]);
  assert.equal(followed.estimate?.totalMinor, 12100000);
  assert.equal(followed.services[0].terms.packageTerms?.allowExtraGuests, true);
  const rate = {
    ...base,
    pricingMode: "rate" as const,
    rateUnit: "pax" as const,
    basePriceMinor: 30000,
    includedMinutes: null,
    allowExtraHours: false,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
  };
  const rateDay = {
    ...day,
    selections: {
      ...day.selections,
      services: [{ id: "service", name: "Service", requestedPax: "60" }],
    },
  };
  assert.equal(
    bookingWizardDay(rateDay, [listing(rate as unknown as typeof base)])
      .estimate?.totalMinor,
    10300000,
  );
  const disabled = bookingWizardDay(rateDay, [
    listing({
      ...base,
      allowExtraGuests: false,
      extraPaxRateMinor: null,
    } as unknown as typeof base),
  ]);
  assert.match(disabled.error, /Extra guests are not available/);
});
