import assert from "node:assert/strict";
import test from "node:test";
import {
  manualDayError,
  newManualDay,
  type ManualDay,
} from "../../src/components/booking-requests/manual-booking-days";
import type { PublicService } from "../../src/lib/data/catalog/services";

const service = { id: "ABC", name: "DJ" } as PublicService;

const day = (date: string, guestCount: string, hours: string): ManualDay => ({
  ...newManualDay(),
  date,
  guestCount,
  services: [{ service, hours }],
});

test("validates each dated day independently and allows the same service across days", () => {
  const friday = day("2099-06-12", "50", "6");
  const saturday = day("2099-06-13", "120", "3");
  assert.equal(manualDayError([saturday, friday]), "");
  assert.match(manualDayError([{ ...friday, date: "" }]), /valid date/);
  assert.match(
    manualDayError([friday, { ...saturday, date: friday.date }]),
    /different date/,
  );
  assert.match(manualDayError([{ ...friday, guestCount: "0" }]), /guest count/);
  assert.match(
    manualDayError([{ ...friday, services: [{ service, hours: "1.5" }] }]),
    /whole requested hours/,
  );
  assert.match(
    manualDayError([
      {
        ...friday,
        services: [
          { service, hours: "2" },
          { service, hours: "3" },
        ],
      },
    ]),
    /once/,
  );
});
