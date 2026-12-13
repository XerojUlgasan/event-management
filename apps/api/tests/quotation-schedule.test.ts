import assert from "node:assert/strict";
import test from "node:test";
import { quotedEventDay } from "../src/data/booking-requests/list-booking-event-days.js";
import { quotationScopeRevision } from "../src/data/booking-requests/quotation-event-scope.js";
import { eventScopeSchema } from "@event-management/contracts/inquiry-confirmation";

const dayId = "a002ce5d-ecdd-49be-bcdd-051652fa9941";

test("quotation day snapshots preserve the overnight boundary and omit private day data", () => {
  const day = quotedEventDay({
    id: dayId,
    date: "2099-12-20",
    startsAt: "2099-12-20T14:00:00.000Z",
    endsAt: "2099-12-20T18:00:00.000Z",
    endDate: "2099-12-21",
    venueId: null,
    venueName: "Garden Hall",
    venueDetails: "Ground floor",
    setup: "Banquet",
    services: [
      {
        serviceId: null,
        name: "Photography",
        hours: 4,
        notes: "Private delivery note",
        included: false,
        updatedAt: null,
      },
    ],
    replacementEventDayId: null,
    status: "requested",
  });

  assert.equal(day.id, dayId);
  assert.equal(day.endDate, "2099-12-21");
  assert.deepEqual(day.services, [
    { serviceId: null, name: "Photography", hours: 4 },
  ]);
  assert.equal("status" in day, false);
});

test("scope revision ignores terms and detects a changed event day", () => {
  const scope = eventScopeSchema.parse({
    eventType: "Birthday",
    days: [
      {
        id: dayId,
        date: "2099-12-21",
        startsAt: null,
        endsAt: null,
        endDate: null,
        venueId: null,
        venueName: null,
        venueDetails: null,
        setup: null,
        services: [],
      },
    ],
    timeZone: "Asia/Manila",
    guestCount: null,
    packageName: "Standard",
    services: [],
    commitments: null,
    terms: null,
  });
  assert.equal(
    quotationScopeRevision(scope),
    quotationScopeRevision({ ...scope, terms: "Due in 30 days" }),
  );
  assert.notEqual(
    quotationScopeRevision(scope),
    quotationScopeRevision({
      ...scope,
      days: [{ ...scope.days[0]!, venueName: "Garden Hall" }],
    }),
  );
});
