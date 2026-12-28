import { bookingWizardDay } from "../../src/components/booking-requests/booking-wizard-day";
import {
  newInquiryDay,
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

test("philippine mobile validation enforces ten digits starting with 9", () => {
  assert.equal(parsePhilippineMobileDigits("+63 912 345 6789"), "9123456789");
  assert.equal(isValidPhilippineMobile("9123456789"), true);
  assert.match(philippineMobileValidationMessage("8123456789"), /start with 9/);
  assert.equal(formatPhilippineMobileStorage("9123456789"), "+63 912 345 6789");
});
test("uses a service's maximum for its default guests and blocks excess input", () => {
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
      maximumPax: 120,
      maximumMinutes: null,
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
  assert.equal(valid.normalized.services[0].requestedPax, 120);
  assert.equal(valid.normalized.endsAt, null);
  assert.equal(valid.error, "");
  assert.equal(valid.estimate?.totalMinor, 940000);

  day.selections.services[0].requestedPax = "130";
  assert.match(
    bookingWizardDay(day, [dessert]).error,
    /Dessert Bar.*maximum of 120/,
  );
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
        includedPax: 50,
        includedMinutes: 180,
        allowExtraGuests: true,
        extraPaxRateMinor: null,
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
          maximumPax: null,
          maximumMinutes: null,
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
