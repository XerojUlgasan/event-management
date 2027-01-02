import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptedQuote,
  act,
  activeSlots,
  at,
  booking,
  call,
  checkoutBooking,
  confirm,
  confirmedBooking,
  customer,
  createForeignAdmin,
  hall,
  limitPath,
  pay,
  payments,
  plan,
  pool,
  setLimit,
  slots,
  states,
  useVenueSlots,
  withRulesOff,
  workflow,
  xendit,
  type Day,
} from "../helpers/venue-slots.js";

useVenueSlots();

test("only the venue's organizer can read or set its event limit", async () => {
  const venue = await hall(null);
  const path = limitPath(venue);
  const foreignAdmin = await createForeignAdmin();

  const put = (maxSimultaneousEvents: unknown, status: number, as?: string) =>
    call(path, { method: "PUT", body: { maxSimultaneousEvents }, status, as });

  assert.deepEqual(await call(path), { maxSimultaneousEvents: null });
  assert.deepEqual(await put(3, 200), { maxSimultaneousEvents: 3 });

  for (const invalid of [0, -1, 1.5, "2", "", 2147483648, undefined])
    await put(invalid, 400);

  assert.deepEqual(await put(null, 200), { maxSimultaneousEvents: null });
  assert.deepEqual(await put(3, 200), { maxSimultaneousEvents: 3 });

  await call(path, {
    method: "PUT",
    body: { maxSimultaneousEvents: 2, override: true },
    status: 400,
  });

  for (const [as, status] of [
    [foreignAdmin, 404],
    [customer, 403],
    ["", 401],
  ] as const) {
    await put(9, status, as);
    await call(path, { as, status });
  }

  assert.deepEqual(await call(path), { maxSimultaneousEvents: 3 });
});

test("a limit of two allows two overlapping events and refuses the third", async () => {
  const venue = await hall(2);
  await confirmedBooking([at(venue, "2099-01-01", 8, 12)]);
  await confirmedBooking([at(venue, "2099-01-01", 9, 11)]);
  const third = await booking([at(venue, "2099-01-01", 10, 14)]);
  const quote = await acceptedQuote(third.id, { deposit: 0 });
  assert.deepEqual((await confirm(third.id, quote, 409)).venueConflict, {
    venueId: venue,
    eventDayId: third.days[0],
    startsAt: "2099-01-01T10:00:00.000Z",
    endsAt: "2099-01-01T11:00:00.000Z",
    taken: 2,
    requested: 1,
    limit: 2,
  });
  // No request can carry an override past the limit.
  await call(`/organizer-operations/inquiries/${third.id}/confirmation`, {
    body: { quotationId: quote, override: true },
    status: 400,
  });
  // Another venue of the same organizer is not affected.
  await confirmedBooking([at(await hall(1), "2099-01-01", 10, 14)]);
});

test("a venue without a limit accepts every event and still records slots", async () => {
  const venue = await hall(null);

  for (let event = 0; event < 3; event += 1)
    assert.deepEqual(
      await states((await confirmedBooking([at(venue, "2099-01-01")])).id),
      ["secured"],
    );

  // Setting a limit later counts the events that are already there.
  await setLimit(venue, 3);
  const next = await booking([at(venue, "2099-01-01")]);
  await confirm(next.id, await acceptedQuote(next.id, { deposit: 0 }), 409);
});

for (const autoConfirm of [false, true])
  test(`the fourth of four slots resumes, pays and confirms ${autoConfirm ? "automatically" : "by hand"} while the count stays four`, async () => {
    const venue = await hall(4);

    const day = () => [at(venue, "2099-01-01")];

    for (let event = 0; event < 3; event += 1) await confirmedBooking(day());

    const fourth = await booking(day());
    const quote = await acceptedQuote(fourth.id, { autoConfirm });
    const checkout = await pay(quote);
    const fifth = await booking(day());
    const fifthQuote = await acceptedQuote(fifth.id, { deposit: 0 });

    const refuseFifth = async () => {
      const { venueConflict } = await confirm(fifth.id, fifthQuote, 409);
      assert.deepEqual([venueConflict.taken, venueConflict.limit], [4, 4]);
    };

    const occupied = async () =>
      (
        await pool.query(
          "SELECT count(*)::int n FROM venue_reservations WHERE venue_id=$1 AND state<>'released'",
          [venue],
        )
      ).rows[0].n;

    await refuseFifth();
    assert.deepEqual(await pay(quote), checkout);
    assert.equal(await occupied(), 4);
    await xendit.settle((await payments(fourth.id))[0]!.id, "completed");
    assert.deepEqual(await states(fourth.id), ["secured"]);
    assert.equal(await occupied(), 4);

    if (!autoConfirm) await confirm(fourth.id, quote);

    assert.deepEqual(
      (await workflow(fourth.id)).days.map(({ status }) => status),
      ["scheduled"],
    );
    assert.deepEqual(await states(fourth.id), ["secured"]);
    assert.equal(await occupied(), 4);
    await refuseFifth();
    assert.deepEqual(await states(fifth.id), []);
  });

test("an event ending at midnight keeps its cleanup time, then the next one fits", async () => {
  const venue = await hall(1, { cleanup: 30 });
  await confirmedBooking([
    {
      venue,
      start: "2099-01-01T22:00:00.000Z",
      end: "2099-01-02T00:00:00.000Z",
    },
  ]);

  const from = async (minute: string, status: number) => {
    const made = await booking([
      {
        venue,
        start: `2099-01-02T00:${minute}:00.000Z`,
        end: "2099-01-02T02:00:00.000Z",
      },
    ]);
    await confirm(
      made.id,
      await acceptedQuote(made.id, { deposit: 0 }),
      status,
    );
  };

  await from("15", 409);
  await from("30", 200);
});

test("a venue without a limit never holds back or flags a payment", async () => {
  const venue = await hall(null);

  const day = () => [at(venue, "2099-01-01")];

  // A new quotation can be paid while the old checkout is still open.
  const revised = await checkoutBooking(day());
  await act(revised.id, {
    kind: "save_day",
    eventDayId: revised.days[0]!,
    day: await plan(revised.id, revised.days[0]!, { guestCount: 40 }),
  });
  await pay(await acceptedQuote(revised.id));
  assert.deepEqual(await states(revised.id), ["released", "held"]);

  // A checkout opened before the switch was on has no hold to settle.
  let early: Awaited<ReturnType<typeof checkoutBooking>> | undefined;
  await withRulesOff(async () => {
    early = await checkoutBooking(day());
  });
  await xendit.settle(early!.payment, "completed");
  assert.equal((await payments(early!.id))[0]!.review_reason, null);
  assert.deepEqual(await states(early!.id), ["secured"]);
});

test("lowering a limit keeps existing events and only blocks new time", async () => {
  const venue = await hall(2);
  const kept = await confirmedBooking([at(venue, "2099-01-01", 8, 12)]);
  const held = await checkoutBooking([at(venue, "2099-01-01", 8, 12)]);
  await call(limitPath(venue), {
    method: "PUT",
    body: { maxSimultaneousEvents: 1 },
  });
  assert.deepEqual(await states(kept.id), ["secured"]);
  assert.deepEqual(await pay(held.quote), held.checkout);
  await xendit.settle(held.payment, "completed");
  assert.deepEqual(await states(held.id), ["secured"]);
  assert.equal((await payments(held.id))[0]!.review_reason, null);

  const move = async (day: Day, status: number) => {
    const current = (await workflow(kept.id)).days.find(
      ({ status }) => status === "scheduled",
    )!;

    return act(
      kept.id,
      {
        kind: "move_day",
        eventDayId: current.id,
        day: await plan(kept.id, current.id, day),
      },
      status,
    );
  };

  // A longer event needs new time. A shorter one only uses less.
  await move(at(venue, "2099-01-01", 7, 12), 409);
  await move(at(venue, "2099-01-01", 9, 11), 200);
  assert.deepEqual(
    (await activeSlots(kept.id)).map(({ starts, ends }) => [starts, ends]),
    [["2099-01-01 09:00", "2099-01-01 11:00"]],
  );
  const next = await booking([at(venue, "2099-01-01", 9, 10)]);
  await confirm(next.id, await acceptedQuote(next.id, { deposit: 0 }), 409);
  await confirmedBooking([at(venue, "2099-01-01", 12, 13)]);
});

test("setup and cleanup time counts, across midnight and at exact edges", async () => {
  const venue = await hall(1, { setup: 30, cleanup: 90 });
  const late = await confirmedBooking([
    {
      venue,
      start: "2099-01-01T20:00:00.000Z",
      end: "2099-01-01T23:00:00.000Z",
    },
  ]);
  assert.deepEqual(
    (await slots(late.id)).map(({ starts, ends }) => [starts, ends]),
    [["2099-01-01 19:30", "2099-01-02 00:30"]],
  );
  const early = await booking([
    {
      venue,
      start: "2099-01-02T00:59:00.000Z",
      end: "2099-01-02T03:00:00.000Z",
    },
  ]);
  const { venueConflict } = await confirm(
    early.id,
    await acceptedQuote(early.id, { deposit: 0 }),
    409,
  );
  assert.equal(venueConflict.startsAt, "2099-01-02T00:29:00.000Z");
  assert.equal(venueConflict.endsAt, "2099-01-02T00:30:00.000Z");
  await confirmedBooking([
    {
      venue,
      start: "2099-01-02T01:00:00.000Z",
      end: "2099-01-02T03:00:00.000Z",
    },
  ]);
});

test("blank setup and cleanup times count as zero", async () => {
  const venue = await hall(1, { setup: null, cleanup: null });
  await confirmedBooking([at(venue, "2099-01-01", 8, 10)]);
  await confirmedBooking([at(venue, "2099-01-01", 10, 12)]);
});

test("daylight saving changes never shorten or lengthen a slot", async () => {
  const venue = await hall(1, { setup: 60, cleanup: 60 });
  // New York skips 02:00-03:00 on 2099-03-08. Both bookings use real time.
  const spring = await booking(
    [
      {
        venue,
        start: "2099-03-08T06:30:00.000Z",
        end: "2099-03-08T07:30:00.000Z",
      },
    ],
    "America/New_York",
  );
  await confirm(spring.id, await acceptedQuote(spring.id, { deposit: 0 }));
  assert.deepEqual(
    (await slots(spring.id)).map(({ starts, ends }) => [starts, ends]),
    [["2099-03-08 05:30", "2099-03-08 08:30"]],
  );
  const manila = await booking(
    [
      {
        venue,
        start: "2099-03-08T09:30:00.000Z",
        end: "2099-03-08T11:00:00.000Z",
      },
    ],
    "Asia/Manila",
  );
  await confirm(manila.id, await acceptedQuote(manila.id, { deposit: 0 }));
  const clash = await booking([
    {
      venue,
      start: "2099-03-08T09:00:00.000Z",
      end: "2099-03-08T09:10:00.000Z",
    },
  ]);
  await confirm(clash.id, await acceptedQuote(clash.id, { deposit: 0 }), 409);
});

test("overlapping days of one booking each need a slot", async () => {
  const venue = await hall(1);
  const made = await booking([
    {
      venue,
      start: "2099-01-01T20:00:00.000Z",
      end: "2099-01-02T02:00:00.000Z",
    },
    at(venue, "2099-01-02", 1, 4),
  ]);
  const quote = await acceptedQuote(made.id, { deposit: 0 });
  const { venueConflict } = await confirm(made.id, quote, 409);
  assert.deepEqual(
    [venueConflict.taken, venueConflict.requested, venueConflict.limit],
    [0, 2, 1],
  );
  await setLimit(venue, 2);
  await confirm(made.id, quote);
  assert.deepEqual(await states(made.id), ["secured", "secured"]);
});

test("customers and logs never learn the count or another booking", async (t) => {
  const logged: unknown[] = [];

  for (const level of ["log", "info", "warn", "error"] as const)
    t.mock.method(console, level, (...args: unknown[]) => logged.push(args));

  const venue = await hall(1);
  const other = await confirmedBooking([at(venue, "2099-01-01")]);
  const made = await booking([at(venue, "2099-01-01")]);
  const quote = await acceptedQuote(made.id);
  const refused = await pay(quote, 409);
  assert.deepEqual(Object.keys(refused), ["error"]);

  for (const text of [JSON.stringify(refused), JSON.stringify(logged)]) {
    assert.ok(!text.includes(other.id) && !text.includes(other.days[0]!));
    assert.doesNotMatch(text, /taken|limit|simultaneous|slot/i);
  }
});

test("with the switch off nothing is counted, recorded or refused", async () => {
  await withRulesOff(async () => {
    const venue = await hall(1);

    const day = () => [at(venue, "2099-01-01")];

    const first = await confirmedBooking(day());
    const second = await checkoutBooking(day());
    await xendit.settle(second.payment, "completed");
    assert.equal((await payments(second.id))[0]!.status, "paid");
    const third = await checkoutBooking(day());
    const window =
      Date.parse(third.checkout.expiresAt) -
      (
        await pool.query(
          "SELECT created_at FROM booking_payments WHERE id=$1",
          [third.payment],
        )
      ).rows[0].created_at.getTime();
    assert.ok(Math.abs(window - 30 * 60_000) < 2_000, `${window} ms`);
    await xendit.settle(third.payment, "expired");
    await act(first.id, {
      kind: "move_day",
      eventDayId: first.days[0]!,
      day: await plan(first.id, first.days[0]!, at(venue, "2099-01-02")),
    });

    for (const { id } of [first, second, third])
      assert.deepEqual(await slots(id), []);
  });
});
