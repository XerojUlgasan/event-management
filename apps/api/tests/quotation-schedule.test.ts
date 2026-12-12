import assert from "node:assert/strict";
import test from "node:test";
import { quotationSchedule } from "../src/data/booking-requests/quotation-event-scope.js";

const booking = {
  timeZone: "Asia/Manila",
  requestedDays: [
    {
      date: "2099-07-08",
      startsAt: "2099-07-08T02:00:00.000Z",
      endsAt: "2099-07-08T09:00:00.000Z",
    },
  ],
};

const day = booking.requestedDays[0]!;

test("single-day quote reads the saved times and applies only explicit agreement fields", () => {
  const single = quotationSchedule(booking, null);
  assert.equal(single.startTime, day.startsAt);
  assert.equal(single.endTime, day.endsAt);
  assert.deepEqual(single.dayTimes, [
    { date: day.date, startTime: day.startsAt, endTime: day.endsAt },
  ]);

  const cleared = quotationSchedule(booking, { startTime: null });
  assert.equal(cleared.startTime, null);
  assert.deepEqual(cleared.dayTimes, [
    { date: day.date, startTime: null, endTime: day.endsAt },
  ]);

  const moved = quotationSchedule(booking, {
    eventDate: "2099-07-10",
    startTime: "11:15",
  });
  assert.deepEqual(moved.dayTimes, [
    { date: "2099-07-10", startTime: "11:15", endTime: "17:00" },
  ]);
});

test("moving an overnight booking preserves its next-day end even when the clock looks later", () => {
  const overnight = {
    ...booking,
    requestedDays: [{ ...day, endsAt: "2099-07-09T04:00:00.000Z" }],
  };
  assert.deepEqual(
    quotationSchedule(overnight, { eventDate: "2099-07-12" }).dayTimes,
    [
      {
        date: "2099-07-12",
        startTime: "10:00",
        endTime: "12:00",
        endDate: "2099-07-13",
      },
    ],
  );
  assert.equal(
    quotationSchedule(overnight, { eventDate: "2099-07-12", endTime: null })
      .dayTimes[0]?.endDate,
    undefined,
  );
});

test("multi-day overrides retain each untouched time and allow an explicitly unknown date", () => {
  const multi = {
    ...booking,
    requestedDays: [day, { date: "2099-07-09", startsAt: null, endsAt: null }],
  };
  assert.deepEqual(quotationSchedule(multi, { endTime: "18:00" }).dayTimes, [
    { date: day.date, startTime: day.startsAt, endTime: "18:00" },
    { date: "2099-07-09", startTime: null, endTime: "18:00" },
  ]);
  const cleared = quotationSchedule(multi, { eventDate: null });
  assert.deepEqual(cleared.dates, []);
  assert.deepEqual(cleared.dayTimes, []);
});

test("unknown dates and explicitly cleared zones stay unknown", () => {
  const empty = quotationSchedule({ ...booking, requestedDays: [] }, {});
  assert.deepEqual(empty.dates, []);
  assert.deepEqual(empty.dayTimes, []);
  assert.equal(empty.startTime, null);
  assert.equal(quotationSchedule(booking, { timeZone: null }).timeZone, null);
});

test("changing or clearing the zone keeps agreed wall times consistent with planning", () => {
  for (const timeZone of [null, "America/New_York"]) {
    const schedule = quotationSchedule(booking, { timeZone });
    assert.equal(schedule.timeZone, timeZone);
    assert.equal(schedule.startTime, "10:00");
    assert.equal(schedule.dayTimes[0]!.endTime, "17:00");
    const moved = quotationSchedule(booking, {
      eventDate: "2099-07-11",
      timeZone,
    });
    assert.equal(moved.startTime, "10:00");
    assert.equal(moved.endTime, "17:00");
  }
});
