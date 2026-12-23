import assert from "node:assert/strict";
import test from "node:test";
import {
  manualDayError,
  manualDayPayload,
  newManualDay,
  type ManualDay,
} from "../../src/components/booking-requests/manual-booking-days";
import type { PublicService } from "../../src/lib/data/catalog/services";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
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
  assert.equal(
    manualDayError([
      { ...friday, services: [{ service, hours: "1.5", notes: "" }] },
    ]),
    "",
  );
  assert.match(
    manualDayError([
      { ...friday, services: [{ service, hours: "0", notes: "" }] },
    ]),
    /requested hours/,
  );
  assert.match(
    manualDayError([
      {
        ...friday,
        services: [
          { service, hours: "2", notes: "" },
          { service, hours: "3", notes: "" },
        ],
      },
    ]),
    /once/,
  );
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
  const result = [second, first].map(manualDayPayload);
  assert.equal(result[0].notes, "Lunch");
  assert.equal(result[0].services?.[0].notes, undefined);
  assert.equal(result[1].notes, "Evening");
  assert.equal(result[1].services?.[0].notes, "Quiet setup");
  assert.equal(requestedDaySchema.safeParse(result[0]).success, true);
  assert.equal(requestedDaySchema.safeParse(result[1]).success, true);
  assert.equal(
    manualDayError([
      { ...first, notes: "x".repeat(MAX_SPECIAL_REQUESTS_LENGTH) },
    ]),
    "",
  );
  assert.match(
    manualDayError([
      { ...first, notes: "x".repeat(MAX_SPECIAL_REQUESTS_LENGTH + 1) },
    ]),
    /day notes/,
  );
  assert.match(
    manualDayError([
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
    ]),
    /service notes/,
  );
});
