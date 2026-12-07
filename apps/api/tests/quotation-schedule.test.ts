import assert from "node:assert/strict";
import test from "node:test";
import { quotationSchedule } from "../src/data/booking-requests/quotation-event-scope.js";

const booking = {
  time_zone: "Asia/Manila",
  preferred_date: null,
  starts_at: null,
  ends_at: null,
  requested_days: [
    {
      date: "2099-07-08",
      startsAt: "2099-07-08T02:00:00.000Z",
      endsAt: "2099-07-08T09:00:00.000Z",
    },
  ],
};

const day = booking.requested_days[0]!;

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
    requested_days: [{ ...day, endsAt: "2099-07-09T04:00:00.000Z" }],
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
    requested_days: [day, { date: "2099-07-09", startsAt: null, endsAt: null }],
  };
  assert.deepEqual(quotationSchedule(multi, { endTime: "18:00" }).dayTimes, [
    { date: day.date, startTime: day.startsAt, endTime: "18:00" },
    { date: "2099-07-09", startTime: null, endTime: "18:00" },
  ]);
  const cleared = quotationSchedule(multi, { eventDate: null });
  assert.deepEqual(cleared.dates, []);
  assert.deepEqual(cleared.dayTimes, []);
});

test("requests without per-day records retain their legacy dates and times", () => {
  const legacy = quotationSchedule(
    {
      ...booking,
      requested_days: null,
      preferred_date: day.date,
      starts_at: new Date(day.startsAt),
      ends_at: new Date(day.endsAt),
    },
    null,
  );
  assert.deepEqual(legacy.dayTimes, [
    { date: day.date, startTime: day.startsAt, endTime: day.endsAt },
  ]);
  assert.equal(legacy.startTime, day.startsAt);
});
