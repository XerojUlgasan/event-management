import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { reconcileVenueHoldsService } from "../../src/services/booking-payments/reconcile-holds.js";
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
  db,
  hall,
  lapse,
  paidBooking,
  pay,
  payments,
  plan,
  pool,
  slots,
  states,
  useVenueSlots,
  workflow,
  xendit,
} from "../helpers/venue-slots.js";

useVenueSlots();

const unavailable =
  "This venue is unavailable at the requested time. Contact the organizer to arrange another time, date, or venue.";
const processing =
  "A payment is already being processed. Check again in a few minutes.";

const isConfirmed = async (bookingId: string) =>
  (await workflow(bookingId)).days
    .filter(({ status }) => status !== "cancelled")
    .every(({ status }) => status === "scheduled");

const startCheckout = (quote: string) =>
  import("../../src/services/booking-payments/checkout.js").then(
    async ({ startBookingCheckout }) =>
      startBookingCheckout(
        db,
        quote,
        (
          await db
            .selectFrom("booking_quotations as q")
            .innerJoin("booking_requests as b", "b.id", "q.booking_request_id")
            .select("b.customer_id")
            .where("q.id", "=", quote)
            .executeTakeFirstOrThrow()
        ).customer_id!,
      ),
  );

test("two customers racing for the last slot get exactly one checkout", async () => {
  for (let round = 1; round <= 5; round += 1) {
    const venue = await hall(1);
    const rivals = [
      await booking([at(venue, "2099-01-01")]),
      await booking([at(venue, "2099-01-01", 9, 11)]),
      await booking([at(venue, "2099-01-01", 7, 9)]),
    ];
    const quotes = [];

    for (const { id } of rivals) quotes.push(await acceptedQuote(id));

    const before = xendit.created;
    const results = await Promise.all(quotes.map(startCheckout));

    // 07-09 and 09-11 touch but never overlap, so both of them may win.
    const winners = results.filter((result) => "checkoutUrl" in result);

    const [middle, late, early] = results.map((r) => "checkoutUrl" in r);

    assert.ok(middle ? !late && !early : late && early, `round ${round}`);
    assert.equal(xendit.created - before, winners.length);

    for (const result of results)
      if (!("checkoutUrl" in result))
        assert.deepEqual(result, { message: unavailable, status: 409 });

    for (const [index, { id }] of rivals.entries())
      assert.deepEqual(
        await states(id),
        "checkoutUrl" in results[index]! ? ["held"] : [],
      );
  }
});

test("a second tab, a double click and a resume share one checkout and one hold", async () => {
  const venue = await hall(1);
  const { id } = await booking([
    at(venue, "2099-01-01"),
    at(venue, "2099-01-02"),
  ]);
  const quote = await acceptedQuote(id);
  const before = xendit.created;

  const clicks = await Promise.all([1, 2, 3].map(() => startCheckout(quote)));

  const opened = clicks.find((click) => "checkoutUrl" in click);

  assert.ok(opened);

  for (const click of clicks)
    if (!("checkoutUrl" in click))
      assert.deepEqual(click, { message: processing, status: 409 });
    else assert.deepEqual(click, opened);

  assert.deepEqual(await pay(quote), opened);
  assert.equal(xendit.created - before, 1);
  assert.equal((await payments(id)).length, 1);
  assert.deepEqual(await states(id), ["held", "held"]);
});

test("a booking is held for every day or for none", async () => {
  const [first, second] = [await hall(1), await hall(1)];
  const other = await confirmedBooking([at(second, "2099-01-02")]);
  const { id } = await booking([
    at(first, "2099-01-01"),
    at(second, "2099-01-02", 9, 11),
  ]);
  const quote = await acceptedQuote(id);
  assert.deepEqual(await pay(quote, 409), { error: unavailable });
  assert.deepEqual(await slots(id), []);
  assert.deepEqual(await payments(id), []);

  await act(other.id, { kind: "cancel_day", eventDayId: other.days[0]! });
  await pay(quote);
  assert.deepEqual(await states(id), ["held", "held"]);
});

test("a checkout lasts 30 minutes or until the quotation ends, and only an open one resumes near the end", async (t) => {
  const venue = await hall(3);

  const quoted = async () => {
    const made = await booking([at(venue, "2099-01-01")]);
    const quote = await acceptedQuote(made.id);
    const { rows } = await pool.query(
      "SELECT sent_at + expiry_days * interval '1 day' AS ends FROM booking_quotations WHERE id=$1",
      [quote],
    );

    return { ...made, quote, ends: (rows[0].ends as Date).getTime() };
  };

  const [early, late, tooLate] = [
    await quoted(),
    await quoted(),
    await quoted(),
  ];
  const minutes = 60_000;

  const open = async (quote: string) => {
    const result = await startCheckout(quote);
    assert.ok("checkoutUrl" in result, JSON.stringify(result));

    return result;
  };

  t.mock.timers.enable({ apis: ["Date"], now: early.ends - 60 * minutes });
  const first = await open(early.quote);
  assert.equal(Date.parse(first.expiresAt) - Date.now(), 30 * minutes);

  t.mock.timers.setTime(late.ends - 15 * minutes);
  const second = await open(late.quote);
  assert.equal(Date.parse(second.expiresAt), late.ends);

  // Five minutes later the same checkout has ten left and still resumes.
  t.mock.timers.setTime(late.ends - 10 * minutes);
  assert.deepEqual(await open(late.quote), second);
  assert.deepEqual(await startCheckout(tooLate.quote), {
    message:
      "This quotation expires too soon to start a payment. Ask the organizer for a new one.",
    status: 409,
  });
  assert.deepEqual(await states(tooLate.id), []);
  assert.deepEqual(await states(late.id), ["held"]);
});

test("a closed or cancelled booking cannot resume its checkout and take the venue again", async () => {
  const venue = await hall(1);
  const closed = await checkoutBooking([at(venue, "2099-01-01")]);
  await act(closed.id, {
    kind: "close",
    reason: "no_response",
    note: null,
    publicExplanation: null,
  });
  const cancelled = await checkoutBooking([at(venue, "2099-01-02")]);
  await act(cancelled.id, { kind: "cancel_booking", reason: "Closed" });

  for (const { id, quote } of [closed, cancelled]) {
    assert.deepEqual(await pay(quote, 409), {
      error: "This quotation has no down payment to pay right now",
    });
    assert.deepEqual(await states(id), ["released"]);
  }
});

test("a verified payment secures the slot, and an unpaid end frees it", async () => {
  const venue = await hall(1);

  for (const end of ["expired", "canceled"] as const) {
    const abandoned = await checkoutBooking([at(venue, "2099-01-01")]);
    const waiting = await booking([at(venue, "2099-01-01")]);
    const quote = await acceptedQuote(waiting.id);
    await pay(quote, 409);

    // A callback that Xendit itself does not confirm proves nothing.
    await xendit.callback(abandoned.payment, end, 503);
    assert.deepEqual(await states(abandoned.id), ["held"]);
    await pay(quote, 409);

    await xendit.settle(abandoned.payment, end);
    await xendit.callback(abandoned.payment, end);
    assert.deepEqual(await states(abandoned.id), ["released"]);
    assert.equal((await payments(abandoned.id))[0]!.status, end);

    await pay(quote);
    const [payment] = await payments(waiting.id);
    await xendit.settle(payment!.id, "completed");
    await xendit.callback(payment!.id, "completed");
    assert.deepEqual(await states(waiting.id), ["secured"]);
    assert.ok(await isConfirmed(waiting.id));
    await act(waiting.id, {
      kind: "cancel_day",
      eventDayId: waiting.days[0]!,
    });
  }
});

test("the sweep settles ended checkouts without a callback", async () => {
  const venue = await hall(1);
  const paid = await checkoutBooking([at(venue, "2099-01-01")]);
  const left = await checkoutBooking([at(venue, "2099-01-02")]);
  const open = await checkoutBooking([at(venue, "2099-01-03")]);
  xendit.end(paid.payment, "COMPLETED");
  xendit.end(left.payment, "EXPIRED");

  // Nothing has reached its deadline yet.
  await reconcileVenueHoldsService(db);
  assert.deepEqual(await states(left.id), ["held"]);

  for (const { payment } of [paid, left, open]) await lapse(payment);

  await Promise.all([1, 2].map(() => reconcileVenueHoldsService(db)));
  assert.deepEqual(await states(paid.id), ["secured"]);
  assert.ok(await isConfirmed(paid.id));
  assert.deepEqual(await states(left.id), ["released"]);
  // Xendit still reports this session open, so it could still take money.
  assert.deepEqual(await states(open.id), ["held"]);
});

test("an outage keeps the hold and one stuck checkout does not stop others", async (t) => {
  const errors = t.mock.method(console, "error", () => {});

  const venue = await hall(1);
  const stuck = [];

  for (let day = 1; day <= 6; day += 1)
    stuck.push(await checkoutBooking([at(venue, `2099-02-0${day}`)]));

  const normal = await checkoutBooking([at(venue, "2099-02-20")]);

  for (const { payment } of [...stuck, normal]) {
    xendit.end(payment, "EXPIRED");
    await lapse(payment);
  }

  for (const { payment } of stuck) xendit.unreachable.add(payment);

  await reconcileVenueHoldsService(db);
  assert.deepEqual(await states(normal.id), ["released"]);

  for (const { id } of stuck) assert.deepEqual(await states(id), ["held"]);

  assert.ok(errors.mock.callCount() >= stuck.length);
  xendit.unreachable.clear();
  await reconcileVenueHoldsService(db);

  for (const { id } of stuck) assert.deepEqual(await states(id), ["released"]);
});

async function withCreate(
  t: TestContext,
  mode: typeof xendit.create,
  run: () => Promise<unknown>,
) {
  t.mock.method(console, "error", () => {});
  xendit.create = mode;

  try {
    await run();
  } finally {
    xendit.create = "ok";
  }
}

test("a lost create response holds until its expiry and never opens a second session", async (t) => {
  const venue = await hall(1);
  const lost = await booking([at(venue, "2099-01-01")]);
  const quote = await acceptedQuote(lost.id);
  const rival = await booking([at(venue, "2099-01-01")]);
  const rivalQuote = await acceptedQuote(rival.id);
  const before = xendit.created;
  await withCreate(t, "lost", () => pay(quote, 503));
  assert.deepEqual(await pay(quote, 409), { error: processing });
  await reconcileVenueHoldsService(db);
  await pay(rivalQuote, 409);
  assert.equal(xendit.created - before, 1);
  assert.deepEqual(await states(lost.id), ["held"]);

  const [payment] = await payments(lost.id);
  await lapse(payment!.id);
  await reconcileVenueHoldsService(db);
  assert.deepEqual(await states(lost.id), ["released"]);
  assert.equal((await payments(lost.id))[0]!.status, "expired");

  // The customer did pay in that lost session. The slot is free, so it is theirs.
  await xendit.settle(payment!.id, "completed");
  assert.deepEqual(await states(lost.id), ["released", "secured"]);
  assert.deepEqual(await payments(lost.id), [
    { id: payment!.id, status: "paid", review_reason: null },
  ]);
  assert.ok(await isConfirmed(lost.id));
  await pay(rivalQuote, 409);
});

test("a refused create frees the slot at once, but an unsafe expiry keeps it", async (t) => {
  const venue = await hall(1);
  const made = await booking([at(venue, "2099-01-01")]);
  const quote = await acceptedQuote(made.id);
  await withCreate(t, "refused", () => pay(quote, 503));
  assert.deepEqual(await states(made.id), ["released"]);

  // This session would take money after the promised hold, so it is not shown.
  await withCreate(t, "longer", () => pay(quote, 503));
  assert.deepEqual(await states(made.id), ["released", "held"]);
  assert.deepEqual(await pay(quote, 409), { error: processing });
  const payment = (await payments(made.id)).at(-1)!;
  xendit.end(payment.id, "EXPIRED");
  await pay(quote);
  assert.deepEqual(await states(made.id), ["released", "released", "held"]);
});

test("a late payment never takes a slot that another booking now has", async () => {
  const venue = await hall(1);
  const late = await checkoutBooking([at(venue, "2099-01-01")]);
  await xendit.settle(late.payment, "expired");
  const next = await checkoutBooking([at(venue, "2099-01-01", 9, 11)]);
  await xendit.settle(late.payment, "completed");
  assert.deepEqual(await payments(late.id), [
    { id: late.payment, status: "paid", review_reason: "venue_unavailable" },
  ]);
  assert.deepEqual(await states(late.id), ["released"]);
  assert.equal(await isConfirmed(late.id), false);
  await confirm(late.id, late.quote, 409);
  const { rows } = await pool.query(
    "SELECT type, payload->'needsReview' review FROM notifications WHERE source_event_id=$1 ORDER BY type",
    [late.payment],
  );
  // Only the organizer is told that the venue needs a decision.
  assert.deepEqual(rows, [
    { type: "payment_received", review: true },
    { type: "payment_sent", review: null },
  ]);
  await xendit.settle(next.payment, "completed");
  assert.deepEqual(await states(next.id), ["secured"]);
});

test("a late payment takes over the hold of the booking's newer checkout", async () => {
  const venue = await hall(1);
  const made = await checkoutBooking([at(venue, "2099-01-01")]);
  await xendit.settle(made.payment, "expired");
  await pay(made.quote);
  const [, retry] = await payments(made.id);
  assert.deepEqual(await states(made.id), ["released", "held"]);

  await xendit.settle(made.payment, "completed");
  assert.equal((await payments(made.id))[0]!.review_reason, null);
  assert.deepEqual(await states(made.id), ["released", "secured"]);
  assert.ok(await isConfirmed(made.id));

  await xendit.settle(retry!.id, "completed");
  assert.equal((await payments(made.id))[1]!.review_reason, "duplicate");
  assert.deepEqual(await states(made.id), ["released", "secured"]);
});

test("changing a day during checkout frees the old time and a payment cannot buy it", async () => {
  const venue = await hall(1);
  const changed = await checkoutBooking([
    at(venue, "2099-01-01"),
    at(venue, "2099-01-02"),
  ]);
  const { bookingRevision } = await workflow(changed.id);
  await call(
    `/booking-requests/${changed.id}/requested-days/${changed.days[0]}/times`,
    {
      method: "PATCH",
      as: customer,
      body: {
        startsAt: "2099-01-01T12:00:00Z",
        endsAt: "2099-01-01T14:00:00Z",
        expectedUpdatedAt: bookingRevision,
      },
    },
  );
  assert.deepEqual(
    (await slots(changed.id)).map((slot) => [slot.event_day_id, slot.state]),
    [
      [changed.days[0], "released"],
      [changed.days[1], "held"],
    ],
  );
  const other = await confirmedBooking([at(venue, "2099-01-01")]);

  await xendit.settle(changed.payment, "completed");
  assert.equal((await payments(changed.id))[0]!.review_reason, "outdated");
  assert.equal(await isConfirmed(changed.id), false);
  // The unchanged day stays paid for. The changed day has no slot at all.
  assert.deepEqual(
    (await activeSlots(changed.id)).map((slot) => [
      slot.event_day_id,
      slot.state,
    ]),
    [[changed.days[1], "secured"]],
  );
  assert.deepEqual(await states(other.id), ["secured"]);
});

test("an edit that keeps the venue and time keeps the hold", async () => {
  const venue = await hall(1);
  const made = await checkoutBooking([at(venue, "2099-01-01")]);
  await act(made.id, {
    kind: "save_day",
    eventDayId: made.days[0]!,
    day: await plan(made.id, made.days[0]!, { guestCount: 40 }),
  });
  assert.deepEqual(await states(made.id), ["held"]);

  // The replaced quotation's checkout could still be paid, so wait for its end.
  const next = await acceptedQuote(made.id);
  assert.deepEqual(await pay(next, 409), { error: processing });
  xendit.end(made.payment, "EXPIRED");
  await pay(next);
  assert.deepEqual(await states(made.id), ["released", "held"]);
});

test("cancelling during checkout frees the venue and records a later payment", async () => {
  const venue = await hall(1);
  const made = await checkoutBooking([at(venue, "2099-01-01")]);
  await call(`/booking-requests/${made.id}/cancel`, {
    method: "PATCH",
    as: customer,
    body: { reason: "Plans changed" },
  });
  assert.deepEqual(await states(made.id), ["released"]);
  const other = await confirmedBooking([at(venue, "2099-01-01")]);
  await xendit.settle(made.payment, "completed");
  assert.deepEqual(await payments(made.id), [
    { id: made.payment, status: "paid", review_reason: "booking_closed" },
  ]);
  assert.deepEqual(await states(made.id), ["released"]);
  assert.deepEqual(await states(other.id), ["secured"]);
});

test("a second payment on a booking that already has its slots needs no review", async () => {
  const venue = await hall(1);
  const made = await paidBooking([at(venue, "2099-01-01")]);
  assert.deepEqual(await states(made.id), ["secured"]);

  const second = await acceptedQuote(made.id, { deposit: 3_000 });
  await pay(second);
  const [, payment] = await payments(made.id);
  await xendit.settle(payment!.id, "completed");
  assert.equal((await payments(made.id))[1]!.review_reason, null);
  assert.deepEqual(await states(made.id), ["secured"]);
  assert.ok(await isConfirmed(made.id));
});

const customerQuote = async (bookingId: string, quote: string) => {
  const history = await call(
    `/booking-requests/${bookingId}/quotations?quotationId=${quote}`,
    { as: customer },
  );

  return (
    history.quotations.find((q: { id: string }) => q.id === quote) ??
    history.currentOffer
  );
};

test("a live checkout reports its end, resumes under the minimum window, and clears after it ends", async (t) => {
  const venue = await hall(3);
  const made = await booking([at(venue, "2099-01-01")]);
  const quote = await acceptedQuote(made.id, { expiryDays: 1 });
  const { rows } = await pool.query(
    "SELECT sent_at + expiry_days * interval '1 day' AS ends FROM booking_quotations WHERE id=$1",
    [quote],
  );
  const ends = (rows[0]!.ends as Date).getTime();

  // 25 minutes before the deadline a new checkout still fits; its session
  // then stays open until the deadline itself.
  t.mock.timers.enable({ apis: ["Date"], now: ends - 25 * 60_000 });
  const checkout = await pay(quote);
  assert.ok("checkoutUrl" in checkout);
  assert.equal(Date.parse(checkout.expiresAt), ends);

  const live = await customerQuote(made.id, quote);
  assert.equal(live.payment.checkoutEndsAt, checkout.expiresAt);
  assert.equal(live.payment.canResume, true);
  assert.equal(live.payment.canPay, true);
  assert.ok(live.evaluatedAt);

  // Ten minutes left: too soon for a new checkout, but the open one resumes.
  t.mock.timers.setTime(ends - 10 * 60_000);
  const closing = await customerQuote(made.id, quote);
  assert.equal(closing.payment.checkoutEndsAt, checkout.expiresAt);
  assert.equal(closing.payment.canResume, true);
  assert.equal(closing.payment.canPay, false);
  assert.ok(closing.evaluatedAt);

  t.mock.timers.setTime(ends + 60_000);
  const ended = await customerQuote(made.id, quote);
  assert.equal(ended.payment.checkoutEndsAt, null);
  assert.equal(ended.payment.canResume, false);
});

test("a venue-unavailable payment blocks paying again until a new quotation credits it", async () => {
  const venue = await hall(1);
  const late = await checkoutBooking([at(venue, "2099-01-01")]);
  await xendit.settle(late.payment, "expired");
  const next = await checkoutBooking([at(venue, "2099-01-01", 9, 11)]);
  await xendit.settle(late.payment, "completed");
  assert.equal(
    (await payments(late.id))[0]!.review_reason,
    "venue_unavailable",
  );

  const held = await customerQuote(late.id, late.quote);
  assert.equal(held.payment.venueUnavailableMinor, 200_000);
  assert.equal(held.payment.canPay, false);
  assert.equal(held.payment.canResume, false);

  assert.deepEqual(await pay(late.quote, 409), {
    error:
      "We received your payment, but this venue is no longer available at this time. Contact the organizer before paying again.",
  });
  assert.equal((await payments(late.id)).length, 1);

  // Free the slot the unpaid checkout of the other booking still holds.
  await xendit.settle(next.payment, "expired");

  const revised = await acceptedQuote(late.id, {
    deposit: 3_000,
    previousPaymentMinor: 200_000,
  });
  const credited = await customerQuote(late.id, revised);
  assert.equal(credited.payment.appliedCreditMinor, 200_000);
  assert.equal(credited.payment.dueMinor, 100_000);
  assert.equal(credited.payment.venueUnavailableMinor, 0);

  await pay(revised);
  const [, payment] = await payments(late.id);
  await xendit.settle(payment!.id, "completed");
  assert.equal((await payments(late.id))[1]!.review_reason, null);
  assert.deepEqual(await states(late.id), ["released", "secured"]);

  // The credited payment no longer counts as unavailable on the old version.
  const old = await customerQuote(late.id, late.quote);
  assert.equal(old.payment.venueUnavailableMinor, 0);
});

test("venue slot rules are on unless explicitly disabled", async () => {
  const { config } = await import("../../src/env.js");
  const { venueSlotRulesEnabled } =
    await import("../../src/utils/venue-slot-rules.js");
  const previous = config.VENUE_SLOT_RULES_ENABLED;

  try {
    config.VENUE_SLOT_RULES_ENABLED = undefined;
    assert.equal(venueSlotRulesEnabled(), true);
    config.VENUE_SLOT_RULES_ENABLED = "false";
    assert.equal(venueSlotRulesEnabled(), false);
    config.VENUE_SLOT_RULES_ENABLED = "true";
    assert.equal(venueSlotRulesEnabled(), true);
  } finally {
    config.VENUE_SLOT_RULES_ENABLED = previous;
  }
});
