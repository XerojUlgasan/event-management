import assert from "node:assert/strict";
import { test } from "node:test";
import { reviseVenueFixture } from "../helpers/catalog-versions.js";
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
  paidBooking,
  plan,
  pool,
  slots,
  states,
  useVenueSlots,
  workflow,
  type Day,
  type Source,
} from "../helpers/venue-slots.js";

useVenueSlots();

const full =
  "This venue is full at the requested time. Choose another time, date or venue.";

const unavailable =
  "This venue is unavailable at the requested time. Contact the organizer to arrange another time, date, or venue.";

const changeRequests = "/organizers/test-organizer/change-requests";

const dayStatus = async (bookingId: string) =>
  (await workflow(bookingId)).days.map(({ status }) => status);

const times = async (bookingId: string) =>
  (await activeSlots(bookingId)).map(({ starts, ends }) => [starts, ends]);

async function requestChange(bookingId: string, dayId: string, body: unknown) {
  const { request } = await call(
    `/booking-requests/${bookingId}/days/${dayId}/change-requests`,
    { as: customer, body, status: 201 },
  );

  return request.id as string;
}

async function editDay(bookingId: string, dayId: string, input: Partial<Day>) {
  const day = (await workflow(bookingId)).days.find(({ id }) => id === dayId)!;

  return {
    kind: "edit_day",
    expectedUpdatedAt: day.updatedAt,
    payload: { day: await plan(bookingId, dayId, input) },
  };
}

const setStatus = (bookingId: string, status: "accepted" | "cancelled") =>
  call(`/admin/booking-requests/${bookingId}/status`, {
    method: "PATCH",
    body: { status, reason: "Closed" },
  });

/** The older move endpoint needs a manual booking accepted before it was confirmed. */
async function acceptedManualBooking(days: Day[]) {
  const made = await booking(days, "UTC", "manual");
  await setStatus(made.id, "accepted");
  await confirm(made.id, await acceptedQuote(made.id, { deposit: 0 }));

  return made;
}

/** Each way an organizer can put a confirmed day at another time. */
const moves: Record<
  string,
  (
    bookingId: string,
    dayId: string,
    to: Day,
  ) => Promise<(status: number) => Promise<any>>
> = {
  "moving the day": async (bookingId, eventDayId, to) => async (status) =>
    act(
      bookingId,
      {
        kind: "move_day",
        eventDayId,
        day: await plan(bookingId, eventDayId, to),
      },
      status,
    ),
  "the event day endpoint": async (_bookingId, dayId, to) => (status) =>
    call(`/admin/event-days/${dayId}/move`, {
      status,
      body: { day: to.start.slice(0, 10), startsAt: to.start, endsAt: to.end },
    }),
  "approving a new date": async (bookingId, dayId, to) => {
    const id = await requestChange(bookingId, dayId, {
      kind: "reschedule",
      proposedDate: to.start.slice(0, 10),
    });

    return (status) =>
      call(`${changeRequests}/${id}/decision`, {
        status,
        body: { decision: "approve", availabilityConfirmed: true },
      });
  },
  "approving an edited day": async (bookingId, dayId, to) => {
    const id = await requestChange(
      bookingId,
      dayId,
      await editDay(bookingId, dayId, to),
    );

    return (status) =>
      call(`${changeRequests}/${id}/decision`, {
        status,
        body: { decision: "approve", availabilityConfirmed: true },
      });
  },
};

for (const [name, prepare] of Object.entries(moves))
  test(`${name} needs a free slot and keeps the original one until it has it`, async () => {
    const venue = await hall(1);
    const made = await (
      name === "the event day endpoint"
        ? acceptedManualBooking
        : confirmedBooking
    )([at(venue, "2099-01-01")]);
    const other = await confirmedBooking([at(venue, "2099-01-05")]);
    const [day] = made.days;
    const before = await slots(made.id);
    const run = await prepare(made.id, day!, at(venue, "2099-01-05"));

    assert.deepEqual(await run(409), {
      error: full,
      venueConflict: {
        venueId: venue,
        eventDayId: day,
        startsAt: "2099-01-05T08:00:00.000Z",
        endsAt: "2099-01-05T10:00:00.000Z",
        taken: 1,
        requested: 1,
        limit: 1,
      },
    });
    assert.deepEqual(await slots(made.id), before);
    assert.deepEqual(await dayStatus(made.id), ["scheduled"]);

    await act(other.id, { kind: "cancel_day", eventDayId: other.days[0]! });
    await run(200);
    assert.deepEqual(await states(made.id), ["released", "secured"]);
    assert.deepEqual(await times(made.id), [
      ["2099-01-05 08:00", "2099-01-05 10:00"],
    ]);
    // The old time is free again, and the new time is not.
    await confirmedBooking([at(venue, "2099-01-01")]);
    const late = await booking([at(venue, "2099-01-05")]);
    await confirm(late.id, await acceptedQuote(late.id, { deposit: 0 }), 409);
  });

test("approving another venue moves the slot to that venue", async () => {
  const [from, to] = [await hall(1), await hall(1)];
  const made = await confirmedBooking([at(from, "2099-01-01")]);
  const other = await confirmedBooking([at(to, "2099-01-01", 9, 11)]);
  const day = made.days[0]!;
  const request = await requestChange(
    made.id,
    day,
    await editDay(made.id, day, { venue: to }),
  );

  const decide = (status: number) =>
    call(`${changeRequests}/${request}/decision`, {
      status,
      body: { decision: "approve", availabilityConfirmed: true },
    });

  const { venueConflict } = await decide(409);
  assert.equal(venueConflict.venueId, to);
  assert.equal(venueConflict.startsAt, "2099-01-01T09:00:00.000Z");
  assert.equal(venueConflict.endsAt, "2099-01-01T10:00:00.000Z");
  assert.equal((await activeSlots(made.id))[0]!.venue_id, from);

  await act(other.id, { kind: "cancel_day", eventDayId: other.days[0]! });
  await decide(200);
  assert.deepEqual(
    (await slots(made.id)).map(({ venue_id, state }) => [venue_id, state]),
    [
      [from, "released"],
      [to, "secured"],
    ],
  );
});

test("a customer changing a paid day learns only that the venue is unavailable", async () => {
  const venue = await hall(1);
  const made = await paidBooking([at(venue, "2099-01-01")]);
  await confirmedBooking([at(venue, "2099-01-01", 12, 14)]);
  const { bookingRevision } = await workflow(made.id);

  const save = (hours: [string, string], status: number) =>
    call(`/booking-requests/${made.id}/requested-days/${made.days[0]}/times`, {
      method: "PATCH",
      as: customer,
      status,
      body: {
        startsAt: `2099-01-01T${hours[0]}:00Z`,
        endsAt: `2099-01-01T${hours[1]}:00Z`,
        expectedUpdatedAt: bookingRevision,
      },
    });

  assert.deepEqual(await save(["11:00", "13:00"], 409), { error: unavailable });
  assert.deepEqual(await times(made.id), [
    ["2099-01-01 08:00", "2099-01-01 10:00"],
  ]);
  await save(["10:00", "12:00"], 200);
  assert.deepEqual(await times(made.id), [
    ["2099-01-01 10:00", "2099-01-01 12:00"],
  ]);
});

const endings: Record<
  string,
  {
    run: (bookingId: string, dayId: string) => Promise<unknown>;
    all?: true;
    source?: Source;
  }
> = {
  "cancelling a day": {
    run: (id, eventDayId) => act(id, { kind: "cancel_day", eventDayId }),
  },
  "the event day cancel endpoint": {
    source: "manual",
    run: (_id, dayId) =>
      call(`/admin/event-days/${dayId}/cancel`, { body: {} }),
  },
  "postponing a day": {
    run: (id, eventDayId) => act(id, { kind: "postpone_day", eventDayId }),
  },
  "approving a cancellation": {
    run: async (id, dayId) =>
      call(
        `${changeRequests}/${await requestChange(id, dayId, { kind: "cancel", proposedDate: null })}/decision`,
        { body: { decision: "approve" } },
      ),
  },
  "the organizer cancelling the booking": {
    all: true,
    run: (id) => act(id, { kind: "cancel_booking", reason: "Closed" }),
  },
};

for (const [name, { run, all, source }] of Object.entries(endings))
  test(`${name} frees only the affected days`, async () => {
    const venue = await hall(1);
    const made = await confirmedBooking(
      [at(venue, "2099-01-01"), at(venue, "2099-01-02")],
      source,
    );
    const neighbour = await confirmedBooking([at(venue, "2099-01-03")]);
    await run(made.id, made.days[0]!);
    assert.deepEqual(
      (await slots(made.id)).map(({ state }) => state),
      all ? ["released", "released"] : ["released", "secured"],
    );
    assert.deepEqual(await states(neighbour.id), ["secured"]);
    await confirmedBooking([at(venue, "2099-01-01")]);
  });

test("the booking status endpoint frees the venue of an unconfirmed booking", async () => {
  const venue = await hall(1);
  const made = await checkoutBooking(
    [at(venue, "2099-01-01"), at(venue, "2099-01-02")],
    "manual",
  );
  await setStatus(made.id, "cancelled");
  assert.deepEqual(await states(made.id), ["released", "released"]);
  await confirmedBooking([at(venue, "2099-01-01")]);
});

test("declining a day and closing an inquiry free unpaid holds", async () => {
  const venue = await hall(1);
  const declined = await checkoutBooking([
    at(venue, "2099-01-01"),
    at(venue, "2099-01-02"),
  ]);
  await act(declined.id, {
    kind: "decline_day",
    eventDayId: declined.days[0]!,
    reason: "Unavailable",
  });
  assert.deepEqual(await states(declined.id), ["released", "held"]);
  await act(declined.id, {
    kind: "close",
    reason: "no_response",
    note: null,
    publicExplanation: null,
  });
  assert.deepEqual(await states(declined.id), ["released", "released"]);
});

test("planning an unpaid day neither needs nor takes a slot", async () => {
  const venue = await hall(1);
  const made = await booking([at(venue, "2099-01-01")]);
  await confirmedBooking([at(venue, "2099-01-01")]);
  // Planning reserves nothing, so an unpaid day may be planned over a full time.
  await act(made.id, {
    kind: "save_day",
    eventDayId: made.days[0]!,
    day: await plan(made.id, made.days[0]!, {
      start: "2099-01-01T09:00:00.000Z",
    }),
  });
  assert.deepEqual(await slots(made.id), []);
});

test("a latest venue version with longer buffers must still fit", async () => {
  const venue = await hall(1);
  const made = await paidBooking([at(venue, "2099-01-01")]);
  const next = await confirmedBooking([at(venue, "2099-01-01", 11, 13)]);
  await reviseVenueFixture(db, venue, {
    setup_minutes: 30,
    cleanup_minutes: 90,
  });

  const repin = async (status: number) =>
    call(`/organizer-operations/inquiries/${made.id}/use-latest-version`, {
      status,
      body: {
        eventDayId: made.days[0],
        kind: "venue",
        itemId: venue,
        expectedDayUpdatedAt: (await workflow(made.id)).days[0]!.updatedAt,
      },
    });

  const pinned = async () =>
    (
      await pool.query(
        "SELECT venue_version_id id FROM event_days_venue WHERE event_day_id=$1",
        [made.days[0]],
      )
    ).rows[0].id;

  const before = await pinned();
  const { venueConflict } = await repin(409);
  assert.equal(venueConflict.startsAt, "2099-01-01T11:00:00.000Z");
  assert.equal(venueConflict.endsAt, "2099-01-01T11:30:00.000Z");
  assert.equal(await pinned(), before);
  await act(next.id, { kind: "cancel_day", eventDayId: next.days[0]! });
  await repin(200);
  assert.notEqual(await pinned(), before);
  assert.deepEqual(await times(made.id), [
    ["2099-01-01 07:30", "2099-01-01 11:30"],
  ]);
});

test("a day added to a confirmed booking is reserved when it is confirmed", async () => {
  const venue = await hall(1);
  const made = await confirmedBooking([at(venue, "2099-01-01")]);
  const original = await slots(made.id);
  await act(made.id, {
    kind: "save_day",
    eventDayId: null,
    day: await plan(made.id, made.days[0]!, at(venue, "2099-01-02")),
  });
  assert.deepEqual(await slots(made.id), original);
  const other = await confirmedBooking([at(venue, "2099-01-02")]);
  const quote = await acceptedQuote(made.id, { deposit: 0 });
  const { venueConflict } = await confirm(made.id, quote, 409);
  assert.equal(venueConflict.startsAt, "2099-01-02T08:00:00.000Z");
  await act(other.id, { kind: "cancel_day", eventDayId: other.days[0]! });
  await confirm(made.id, quote);
  assert.deepEqual(await states(made.id), ["secured", "secured"]);
});

test("a day keeps its slot history instead of being removed", async () => {
  const venue = await hall(1);
  const made = await booking([
    at(venue, "2099-01-01"),
    at(venue, "2099-01-02"),
  ]);

  const removeFirst = (status: number) =>
    act(made.id, { kind: "remove_day", eventDayId: made.days[0]! }, status);

  await pool.query(
    `INSERT INTO venue_reservations (organizer_id, booking_request_id, event_day_id, venue_id,
       venue_version_id, occupied_start, occupied_end, setup_minutes, cleanup_minutes, state, release_reason)
     SELECT organizer_id, $1, $2, id, current_version_id, now(), now() + interval '1 hour', 0, 0, 'released', 'test'
     FROM venues WHERE id=$3`,
    [made.id, made.days[0], venue],
  );
  await removeFirst(409);
  assert.equal((await slots(made.id)).length, 1);
  // Days that never had a slot can still be removed.
  await act(made.id, { kind: "remove_day", eventDayId: made.days[1]! });
});

test("a backfilled slot is released or moved like any other", async () => {
  const venue = await hall(1);
  const made = await confirmedBooking([
    at(venue, "2099-01-01"),
    at(venue, "2099-01-02"),
  ]);
  await pool.query(
    "UPDATE venue_reservations SET legacy_backfill=true WHERE booking_request_id=$1",
    [made.id],
  );
  await act(made.id, { kind: "cancel_day", eventDayId: made.days[0]! });
  await act(made.id, {
    kind: "move_day",
    eventDayId: made.days[1]!,
    day: await plan(made.id, made.days[1]!, at(venue, "2099-01-09")),
  });
  assert.deepEqual(await times(made.id), [
    ["2099-01-09 08:00", "2099-01-09 10:00"],
  ]);
});
