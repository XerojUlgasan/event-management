import assert from "node:assert/strict";
import test from "node:test";
import type { BookingRequest } from "../../src/lib/data/booking-requests/requests";
import {
  customerEventPosition,
  groupCustomerEvents,
  groupEventsByOrganizer,
  latestCustomerEvent,
} from "../../src/lib/services/booking-requests/customer-event-timeline";

const now = new Date("2026-11-14T12:00:00.000Z");

test("groups by organizer identity, never by matching names", () => {
  const groups = groupEventsByOrganizer([
    makeRequest({ id: "a", organizerId: "one", organizerName: "Studio" }),
    makeRequest({ id: "b", organizerId: "two", organizerName: "Studio" }),
    makeRequest({ id: "c", organizerId: "one", organizerName: "Studio" }),
    makeRequest({ id: "d", organizerName: "Studio" }),
    makeRequest({ id: "e", organizerName: "Studio" }),
  ]);
  assert.deepEqual(
    groups.map((group) => group.items.map((item) => item.id)),
    [["a", "c"], ["b"], ["d"], ["e"]],
  );
});

test("a public closure moves an inquiry to history even with an open legacy status", () => {
  const item = makeRequest({ salesMilestone: "inquiry_closed" });

  assert.equal(customerEventPosition(item, now).group, "closed");
});

function makeRequest(overrides: Partial<BookingRequest> = {}): BookingRequest {
  return {
    id: "request-fixture",
    reference: "REQ-FIXTURE-001",
    customerId: "fixture-customer-id",
    packageId: "fixture-package-id",
    eventType: "Birthday",
    durationMode: "one_day",
    requestedDays: null,
    eventDays: [requestedDay("2026-11-15")],
    timeZone: "Asia/Manila",
    inquiryDetails: {
      contact: { name: "Sample Customer", phoneNumber: "5551234567" },
      dateFlexible: false,
      datePreference: null,
      guestCount: null,
      budget: null,
      notes: null,
      venue: null,
      venueMode: null,
      venuePreference: null,
      package: { id: "fixture-package-id", name: "Sample package" },
    },
    agreedDetails: {},
    resolvedDetails: {},
    durationHours: null,
    requestedDayCount: 1,
    requestedServices: [],
    packageName: "Sample package",
    packagePrice: { kind: "fixed", currency: "PHP", amountMinor: 0 },
    packageMaxGuests: 1,
    status: "under_review",
    exceedsGuestCapacity: false,
    submittedAt: "2026-11-10T00:00:00.000Z",
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
    ...overrides,
  };
}

function requestedDay(date: string): BookingRequest["eventDays"][number] {
  return {
    id: date,
    date,
    startsAt: null,
    endsAt: null,
    endDate: null,
    status: "requested",
    venueId: null,
    venueName: null,
    venueDetails: null,
    setup: null,
    services: [],
    replacementEventDayId: null,
  };
}

function eventIds(
  group: ReturnType<typeof groupCustomerEvents>[number] | undefined,
) {
  return group?.events.map(({ item }) => item.id);
}

test("uses the request timezone to decide whether a requested date is today", () => {
  const item = makeRequest({
    eventDays: [requestedDay("2026-11-14")],
  });

  assert.deepEqual(
    customerEventPosition(item, new Date("2026-11-13T16:30:00.000Z")),
    {
      group: "today",
      date: "2026-11-14",
      dayCount: 1,
    },
  );
});

test("a nonconsecutive requested-date gap does not make the request a today event", () => {
  const item = makeRequest({
    eventDays: [requestedDay("2026-11-13"), requestedDay("2026-11-15")],
  });

  assert.deepEqual(customerEventPosition(item, now), {
    group: "upcoming",
    date: "2026-11-15",
    dayCount: 2,
  });
});

test("multi-date requests use their nearest future requested date", () => {
  const item = makeRequest({
    eventDays: [
      requestedDay("2026-11-18"),
      requestedDay("2026-11-15"),
      requestedDay("2026-11-16"),
    ],
  });

  assert.deepEqual(customerEventPosition(item, now), {
    group: "upcoming",
    date: "2026-11-15",
    dayCount: 3,
  });
});

test("declined and cancelled requests stay in the closed group regardless of date", () => {
  for (const status of ["declined", "cancelled"] as const) {
    const item = makeRequest({ status });
    assert.equal(customerEventPosition(item, now).group, "closed");
  }
});

test("flexible and unknown dates remain undated, even when the preference mentions a date", () => {
  for (const dateFlexible of [true, false]) {
    const item = makeRequest({
      eventDays: [],
      requestedDayCount: null,
      durationMode: null,
      resolvedDetails: {},
      inquiryDetails: {
        ...makeRequest().inquiryDetails,
        dateFlexible,
        datePreference: dateFlexible ? "Around 2026-11-16" : null,
      },
    });

    assert.deepEqual(customerEventPosition(item, now), {
      group: "undated",
      date: null,
      dayCount: 0,
    });
  }
});

test("upcoming dates sort ascending and past dates sort descending", () => {
  const groups = groupCustomerEvents(
    [
      makeRequest({
        id: "upcoming-later",
        eventDays: [requestedDay("2026-11-18")],
      }),
      makeRequest({
        id: "past-earlier",
        eventDays: [requestedDay("2026-11-09")],
      }),
      makeRequest({
        id: "upcoming-first",
        eventDays: [requestedDay("2026-11-15")],
      }),
      makeRequest({
        id: "past-later",
        eventDays: [requestedDay("2026-11-13")],
      }),
      makeRequest({
        id: "upcoming-middle",
        eventDays: [requestedDay("2026-11-16")],
      }),
      makeRequest({
        id: "past-middle",
        eventDays: [requestedDay("2026-11-11")],
      }),
    ],
    now,
  );

  assert.deepEqual(eventIds(groups.find(({ key }) => key === "upcoming")), [
    "upcoming-first",
    "upcoming-middle",
    "upcoming-later",
  ]);
  assert.deepEqual(eventIds(groups.find(({ key }) => key === "past")), [
    "past-later",
    "past-middle",
    "past-earlier",
  ]);
});

test("confirmed bookings use the scheduled replacement and skip inactive dates", () => {
  const changedDays = [
    {
      ...requestedDay("2026-11-13"),
      status: "moved",
      replacementEventDayId: "2026-11-20",
    },
    { ...requestedDay("2026-11-14"), status: "postponed" },
    { ...requestedDay("2026-11-15"), status: "cancelled" },
  ] satisfies BookingRequest["eventDays"];
  const item = makeRequest({
    status: "accepted",
    salesMilestone: "booking_confirmed",
    eventDays: [
      ...changedDays,
      { ...requestedDay("2026-11-20"), status: "scheduled" },
    ],
  });

  assert.deepEqual(customerEventPosition(item, now), {
    group: "upcoming",
    date: "2026-11-20",
    dayCount: 1,
  });
  assert.deepEqual(
    customerEventPosition({ ...item, eventDays: changedDays }, now),
    {
      group: "changed",
      date: null,
      dayCount: 0,
    },
  );
});

test("an older time-save response cannot replace a cancellation, including an equal revision", () => {
  const cancelled = makeRequest({
    status: "cancelled",
    updatedAt: "2026-11-14T12:00:00.000Z",
  });

  for (const updatedAt of [
    "2026-11-14T11:59:59.000Z",
    "2026-11-14T12:00:00.000Z",
  ]) {
    const timeSave = makeRequest({
      status: "under_review",
      updatedAt,
      eventDays: [
        {
          ...requestedDay("2026-11-15"),
          startsAt: "2026-11-15T09:00:00.000Z",
          endsAt: "2026-11-15T17:00:00.000Z",
        },
      ],
    });

    assert.strictEqual(latestCustomerEvent(cancelled, timeSave), cancelled);
  }
});

test("an older ordinary edit cannot replace the current request", () => {
  const current = makeRequest({
    updatedAt: "2026-11-14T12:00:00.000Z",
    eventDays: [
      {
        ...requestedDay("2026-11-15"),
        startsAt: "2026-11-15T10:00:00.000Z",
        endsAt: "2026-11-15T18:00:00.000Z",
      },
    ],
  });
  const olderEdit = makeRequest({
    updatedAt: "2026-11-14T11:59:59.000Z",
    eventDays: [requestedDay("2026-11-16")],
  });

  assert.strictEqual(latestCustomerEvent(current, olderEdit), current);
});

test("a newer valid time save replaces the current request", () => {
  const current = makeRequest({ updatedAt: "2026-11-14T12:00:00.000Z" });
  const saved = makeRequest({
    updatedAt: "2026-11-14T12:00:01.000Z",
    eventDays: [
      {
        ...requestedDay("2026-11-15"),
        startsAt: "2026-11-15T09:00:00.000Z",
        endsAt: "2026-11-15T17:00:00.000Z",
      },
    ],
  });

  assert.strictEqual(latestCustomerEvent(current, saved), saved);
});

test("a current whole-booking cancellation replaces the confirmed snapshot", () => {
  const confirmed = makeRequest({
    status: "accepted",
    salesMilestone: "booking_confirmed",
    updatedAt: "2026-11-14T12:00:00.000Z",
  });
  const cancelled = makeRequest({
    ...confirmed,
    status: "cancelled",
    updatedAt: "2026-11-14T12:00:01.000Z",
  });

  assert.strictEqual(latestCustomerEvent(confirmed, cancelled), cancelled);
  assert.strictEqual(latestCustomerEvent(cancelled, confirmed), cancelled);
});

test("a delayed time save cannot reopen a confirmed booking or undo a closure", () => {
  const edited = makeRequest({ status: "accepted" });

  for (const salesMilestone of [
    "booking_confirmed",
    "inquiry_closed",
  ] as const) {
    const terminal = { ...edited, salesMilestone };
    assert.strictEqual(latestCustomerEvent(terminal, edited), terminal);
  }

  const reopened = { ...edited, updatedAt: "2026-11-11T00:00:00.000Z" };
  assert.strictEqual(
    latestCustomerEvent(
      { ...edited, salesMilestone: "inquiry_closed" },
      reopened,
    ),
    reopened,
  );
});
