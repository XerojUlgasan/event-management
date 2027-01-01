import assert from "node:assert/strict";
import test from "node:test";
import {
  editDayInputSchema,
  editDaySnapshotSchema,
  getEditDayChanges,
  type EditDaySnapshot,
} from "@event-management/contracts/booking-requests";

const id = "a85bcbcc-fb7b-4eb1-98f2-792172361122";

const day = {
  date: "2027-02-01",
  startsAt: null,
  endsAt: null,
  guestCount: null,
  venueId: null,
  packageId: null,
  setup: null,
  notes: null,
};

const snapshot = editDaySnapshotSchema.parse({
  date: day.date,
  startsAt: day.startsAt,
  endsAt: day.endsAt,
  guestCount: day.guestCount,
  setup: day.setup,
  notes: day.notes,
  package: null,
  venue: {
    kind: null,
    id: null,
    versionId: null,
    name: null,
    customerVenue: null,
    minutes: null,
  },
  services: [],
});

test("edit requests accept a plan and reject organizer-only fields", () => {
  const value = {
    kind: "edit_day",
    expectedUpdatedAt: "2027-01-01T00:00:00Z",
    payload: { day },
  };
  assert.equal(editDayInputSchema.safeParse(value).success, true);
  assert.equal(
    editDayInputSchema.safeParse({
      ...value,
      payload: { day: { ...day, decisionAt: "2027-01-01T00:00:00Z" } },
    }).success,
    false,
  );
});

test("comparison ignores order and equivalent timestamp offsets, but reports service changes", () => {
  const service = (serviceId: string) => ({
    serviceId,
    versionId: null,
    name: serviceId,
    requestedHours: null,
    requestedPax: null,
    notes: null,
    addons: [],
  });

  const second = "b85bcbcc-fb7b-4eb1-98f2-792172361122";
  const before: EditDaySnapshot = {
    ...snapshot,
    startsAt: "2027-02-01T00:00:00Z",
    services: [service(id), service(second)],
  };
  const after: EditDaySnapshot = {
    ...before,
    startsAt: "2027-02-01T08:00:00+08:00",
    services: [...before.services].reverse(),
  };
  assert.deepEqual(getEditDayChanges(before, after), []);
  after.services[0] = { ...after.services[0], requestedPax: 20 };
  assert.equal(
    getEditDayChanges(before, after)[0]?.field,
    `services.${second}.requestedPax`,
  );
});

test("comparison ignores object key order and accepts zero venue minutes", () => {
  const venue = {
    kind: "customer_provided" as const,
    id: null,
    versionId: null,
    name: null,
    customerVenue: { name: "Hall", address: "Main Street", instructions: null },
    minutes: 0,
  };
  const reordered = {
    minutes: 0,
    customerVenue: { instructions: null, address: "Main Street", name: "Hall" },
    name: null,
    versionId: null,
    id: null,
    kind: "customer_provided" as const,
  };
  const before = editDaySnapshotSchema.parse({ ...snapshot, venue });
  const after = { ...before, venue: reordered };
  assert.deepEqual(getEditDayChanges(before, after), []);
});
