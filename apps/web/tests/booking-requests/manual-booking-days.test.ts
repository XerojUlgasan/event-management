import assert from "node:assert/strict";
import test from "node:test";
import {
  manualDayPayload,
  newManualDay,
  toInquiryDay,
  type ManualDay,
} from "../../src/components/booking-requests/manual-booking-days";
import type { PublicService } from "../../src/lib/data/catalog/services";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import {
  inquiryFieldErrors,
  normalizeBookingMobile,
} from "../../src/lib/services/salikha/storefront-intent";
import { MAX_BOOKING_ADDON_HOURS } from "@event-management/contracts/limits/booking-requests";
import { requestedDaySchema } from "@event-management/contracts/booking-draft";

const service = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "DJ",
} as PublicService;

const day = (date: string, guestCount: string, hours: string): ManualDay => ({
  ...newManualDay(),
  date,
  guestCount,
  services: [{ service, hours, notes: "" }],
});

const details = {
  eventType: "Wedding",
  contactName: "Ana Reyes",
  phoneNumber: "9170000000",
  budget: "",
  details: "",
  timeZone: "Asia/Manila",
};

function errorsFor(days: ManualDay[]) {
  return inquiryFieldErrors(details, days.map(toInquiryDay));
}

test("validates each dated day independently and allows the same service across days", () => {
  const friday = day("2099-06-12", "50", "6");
  const saturday = day("2099-06-13", "120", "3");
  assert.deepEqual(errorsFor([saturday, friday]), {});
  assert.match(
    errorsFor([{ ...friday, date: "" }])[`date-${friday.key}`]!,
    /valid date/,
  );
  assert.match(
    errorsFor([friday, { ...saturday, date: friday.date }])[
      `date-${saturday.key}`
    ]!,
    /different date/,
  );

  assert.deepEqual(errorsFor([{ ...friday, guestCount: "9999" }]), {});

  for (const guestCount of ["0", "1e2", "2.5", "10000", "00001"])
    assert.match(
      errorsFor([{ ...friday, guestCount }])[`guestCount-${friday.key}`]!,
      /whole number/,
    );

  for (const hours of ["0", "1.5", String(MAX_BOOKING_ADDON_HOURS + 1)])
    assert.match(
      errorsFor([{ ...friday, services: [{ service, hours, notes: "" }] }])[
        `requestedHours-${service.id}-${friday.key}`
      ]!,
      /whole number/,
    );

  assert.match(
    errorsFor([
      {
        ...friday,
        services: [
          { service, hours: "2", notes: "" },
          { service, hours: "3", notes: "" },
        ],
      },
    ])[`service-${service.id}-${friday.key}`]!,
    /once/,
  );
  assert.match(
    inquiryFieldErrors(details, [toInquiryDay(friday)], {
      multi: true,
    }).days!,
    /two dates/,
  );
  assert.deepEqual(errorsFor([day("2099-06-12", "", "")]), {});
});

test("validates contact, free-form booking details, and the event time zone", () => {
  const friday = toInquiryDay(day("2099-06-12", "", ""));
  const fields = {
    ...details,
    eventType: "   ",
    contactName: "123",
    phoneNumber: normalizeBookingMobile("+63 917 000 00001"),
    budget: "x".repeat(201),
    details: "Notes\0",
    timeZone: "Invalid/Timezone",
  };
  assert.equal(fields.phoneNumber, "91700000001");
  const errors = inquiryFieldErrors(fields, [friday]);
  assert.deepEqual(Object.keys(errors).sort(), [
    "budget",
    "contactName",
    "details",
    "eventType",
    "phoneNumber",
    "timeZone",
  ]);

  const valid = {
    ...details,
    eventType: "Family reunion",
    contactName: "Zoë Reyes",
    phoneNumber: "+63 (917) 000-0000",
    budget: "₱30,000–₱45,000, flexible",
    details: "Indoor welcome\nOutdoor reception",
  };
  assert.deepEqual(inquiryFieldErrors(valid, [friday]), {});
  assert.deepEqual(
    inquiryFieldErrors({ ...valid, phoneNumber: "0917 000 0000" }, [friday]),
    {},
  );

  for (const phoneNumber of ["+1 (202) 555-0142", "917ABC4567", "917000000"]) {
    assert.ok(
      inquiryFieldErrors({ ...valid, phoneNumber }, [friday]).phoneNumber,
    );
  }

  const invalidLetters = inquiryFieldErrors(
    { ...valid, eventType: "Wedding 2026", contactName: "Zoë O’Neil" },
    [friday],
  );
  assert.match(invalidLetters.eventType!, /letters and spaces/);
  assert.match(invalidLetters.contactName!, /letters and spaces/);
});

test("unavailable calendar times and malformed selections point to the affected day", () => {
  const friday = toInquiryDay(day("2027-03-14", "", ""));
  const bad = {
    ...friday,
    startTime: "02:30",
    selections: {
      ...friday.selections,
      venue: { id: "invalid", name: "Old venue" },
    },
  };
  const errors = inquiryFieldErrors(
    { ...details, timeZone: "America/New_York" },
    [bad],
    {
      now: new Date("2027-01-01T00:00:00Z"),
    },
  );
  assert.match(errors[`startTime-${friday.id}`]!, /does not exist/);
  assert.match(errors[`venue-${friday.id}`]!, /choose it again/);
});

test("keeps each day's and service's notes with its selected day in the request", () => {
  const first = {
    ...day("2099-06-12", "50", "6"),
    notes: "  Evening  ",
    services: [{ service, hours: "6", notes: "  Quiet setup  " }],
  };
  const second = {
    ...day("2099-06-13", "120", "3"),
    notes: "Lunch",
    services: [{ service, hours: "3", notes: "" }],
  };

  const result = [second, first].map((day) =>
    manualDayPayload(day, "Asia/Manila"),
  );

  assert.equal(result[0].notes, "Lunch");
  assert.equal(result[0].services?.[0].notes, undefined);
  assert.equal(result[1].notes, "Evening");
  assert.equal(result[1].services?.[0].notes, "Quiet setup");
  assert.equal(requestedDaySchema.safeParse(result[0]).success, true);
  assert.equal(requestedDaySchema.safeParse(result[1]).success, true);
  assert.deepEqual(
    errorsFor([{ ...first, notes: "x".repeat(MAX_SPECIAL_REQUESTS_LENGTH) }]),
    {},
  );
  assert.match(
    errorsFor([
      { ...first, notes: "x".repeat(MAX_SPECIAL_REQUESTS_LENGTH + 1) },
    ])[`notes-${first.key}`]!,
    /characters or fewer/,
  );
  assert.match(
    errorsFor([
      {
        ...first,
        services: [
          {
            service,
            hours: "6",
            notes: "x".repeat(MAX_SPECIAL_REQUESTS_LENGTH + 1),
          },
        ],
      },
    ])[`serviceNotes-${service.id}-${first.key}`]!,
    /characters or fewer/,
  );
});
