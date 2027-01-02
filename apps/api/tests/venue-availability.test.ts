import assert from "node:assert/strict";
import { test } from "node:test";
import {
  peakConflict,
  type OccupiedInterval,
  type ProposedVenueSlot,
} from "../src/services/venue-reservations/availability.js";

const interval = (start: string, end: string): OccupiedInterval => ({
  start: new Date(`2027-01-01T${start}:00Z`),
  end: new Date(`2027-01-01T${end}:00Z`),
});

const slot = (id: string, start: string, end: string): ProposedVenueSlot => ({
  ...interval(start, end),
  venueId: "venue",
  eventDayId: id,
});

test("venue availability uses peak concurrency, not total overlaps", () => {
  const occupied = [interval("10:00", "11:00"), interval("11:00", "12:00")];
  assert.equal(
    peakConflict(occupied, [slot("candidate", "10:00", "12:00")], 2),
    null,
  );
  assert.deepEqual(
    peakConflict(occupied, [slot("candidate", "10:00", "12:00")], 1),
    {
      ...interval("10:00", "11:00"),
      eventDayId: "candidate",
      taken: 1,
    },
  );
});

test("back-to-back intervals fit, including a midnight cleanup boundary", () => {
  const prior = {
    start: new Date("2027-01-01T23:00:00Z"),
    end: new Date("2027-01-02T00:30:00Z"),
  };
  const candidate = {
    venueId: "venue",
    eventDayId: "day",
    start: new Date("2027-01-02T00:30:00Z"),
    end: new Date("2027-01-02T01:30:00Z"),
  };
  assert.equal(peakConflict([prior], [candidate], 1), null);
  candidate.start = new Date("2027-01-02T00:15:00Z");
  assert.equal(peakConflict([prior], [candidate], 1)?.taken, 1);
});

test("proposed days count each other and unrelated over-capacity time does not block", () => {
  const occupied = [interval("08:00", "09:00"), interval("08:00", "09:00")];
  assert.equal(
    peakConflict(occupied, [slot("one", "10:00", "11:00")], 1),
    null,
  );
  assert.equal(
    peakConflict(
      [],
      [slot("one", "10:00", "11:00"), slot("two", "10:30", "11:30")],
      1,
    )?.taken,
    1,
  );
});
