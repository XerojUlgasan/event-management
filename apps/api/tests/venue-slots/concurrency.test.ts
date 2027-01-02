import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { findVenueConflict } from "../../src/services/venue-reservations/availability.js";
import {
  reserveBookingSlots,
  VenueUnavailableError,
} from "../../src/services/venue-reservations/booking-slots.js";
import { testOrganizerId } from "../helpers/test-organizer.js";
import {
  acceptedQuote,
  act,
  at,
  booking,
  call,
  confirmedBooking,
  customer,
  db,
  hall,
  limitPath,
  plan,
  pool,
  states,
  useVenueSlots,
  workflow,
} from "../helpers/venue-slots.js";

useVenueSlots();

const secure = (bookingId: string, beforeCommit = async () => {}) =>
  db.transaction().execute(async (trx) => {
    await trx
      .selectFrom("booking_requests")
      .select("id")
      .where("id", "=", bookingId)
      .forUpdate()
      .execute();
    await reserveBookingSlots(trx, testOrganizerId, bookingId, {
      state: "secured",
    });
    await beforeCommit();
  });

const waiting = async () =>
  (
    await pool.query<{ count: number }>(
      `SELECT count(*)::int FROM pg_stat_activity
       WHERE datname=current_database() AND wait_event_type='Lock'`,
    )
  ).rows[0]!.count;

async function untilWaiting() {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (await waiting()) return;

    await delay(10);
  }

  throw new Error("No transaction is waiting for a lock");
}

test("the second transaction for the last slot waits for the first and then fails", async () => {
  const venue = await hall(1);
  const first = await booking([at(venue, "2099-01-01")]);
  const second = await booking([at(venue, "2099-01-01", 9, 11)]);
  let rival: Promise<unknown> | undefined;

  await secure(first.id, async () => {
    rival = secure(second.id).catch((error: unknown) => error);
    await untilWaiting();
  });
  const error = await rival;
  assert.ok(error instanceof VenueUnavailableError);
  assert.equal(error.conflict.taken, 1);
  assert.deepEqual(await states(first.id), ["secured"]);
  assert.deepEqual(await states(second.id), []);
});

test("the second transaction gets the slot when the first rolls back", async () => {
  const venue = await hall(1);
  const first = await booking([at(venue, "2099-01-01")]);
  const second = await booking([at(venue, "2099-01-01")]);
  let rival: Promise<unknown> | undefined;
  await assert.rejects(
    secure(first.id, async () => {
      rival = secure(second.id);
      await untilWaiting();
      throw new Error("rolled back");
    }),
    /rolled back/,
  );
  await rival;
  assert.deepEqual(await states(first.id), []);
  assert.deepEqual(await states(second.id), ["secured"]);
});

test("bookings that share venues and days in any order never deadlock or overbook", async () => {
  const venues = [await hall(2), await hall(1), await hall(2)];
  const dates = ["2099-03-01", "2099-03-02", "2099-03-03"];

  const moving = [];

  for (let index = 0; index < 3; index += 1)
    moving.push(
      await confirmedBooking([
        at(venues[index]!, `2099-04-0${index + 1}`),
        at(venues[(index + 1) % 3]!, `2099-04-1${index + 1}`),
      ]),
    );

  const fixed = [];

  // Every booking uses the venues in another order across the same dates.
  for (let index = 0; index < 9; index += 1)
    fixed.push(
      await booking(
        dates.map((date, day) =>
          at(venues[(index * (day + 1) + day) % 3]!, date, 8 + (index % 2), 11),
        ),
      ),
    );

  const quotes: string[] = [];

  for (const { id } of fixed.slice(0, 4)) quotes.push(await acceptedQuote(id));

  const expected = (error: unknown) => {
    if (!(error instanceof VenueUnavailableError)) throw error;
  };

  const attempt = async (path: string, body: unknown, as = customer) => {
    const { app } = await import("../../src/app.js");
    const response = await app.request(`/v1${path}`, {
      method: "POST",
      headers: {
        Cookie: as,
        "Content-Type": "application/json",
        "x-organizer-slug": "test-organizer",
      },
      body: JSON.stringify(body),
    });
    assert.ok(
      [200, 201, 409].includes(response.status),
      `${path}: ${response.status} ${await response.text()}`,
    );
  };

  for (let round = 0; round < 3; round += 1)
    await Promise.all([
      ...quotes.map((quote) => attempt(`/quotations/${quote}/payment`, {})),
      ...fixed.slice(4).map(({ id }) => secure(id).catch(expected)),
      ...moving.map(async ({ id }, index) => {
        const day = (await workflow(id)).days.find(
          ({ status }) => status === "scheduled",
        )!;

        const to = at(venues[(index + round) % 3]!, dates[round]!);

        return act(
          id,
          {
            kind: "move_day",
            eventDayId: day.id,
            day: await plan(id, day.id, to),
          },
          200,
        ).catch((error: unknown) => {
          // A full venue is fine here. Anything else is not.
          assert.match(String(error), /409 !== 200|This venue is full/);
        });
      }),
      // An inquiry locks the same venues while it is submitted.
      ...venues.map((venueId, index) =>
        attempt(`/organizers/${testOrganizerId}/inquiries`, {
          submissionKey: randomUUID(),
          eventType: "Wedding",
          contactName: "Customer",
          phoneNumber: "09123456789",
          timeZone: "UTC",
          requestedDays: dates.map((date, day) => ({
            date,
            guestCount: 10,
            venueId: venues[(index + 2 * day) % 3]!,
          })),
        }),
      ),
      ...venues.map((venueId, index) =>
        call(limitPath(venueId), {
          method: "PUT",
          body: { maxSimultaneousEvents: index === 1 ? 1 : 2 },
        }),
      ),
    ]);

  const { rows } = await pool.query(
    `SELECT v.max_simultaneous_events AS max, peak.n FROM venues v
     CROSS JOIN LATERAL (
       SELECT max((SELECT count(*)::int FROM venue_reservations b
         WHERE b.venue_id=a.venue_id AND b.state<>'released'
           AND b.occupied_start<=a.occupied_start AND b.occupied_end>a.occupied_start)) AS n
       FROM venue_reservations a WHERE a.venue_id=v.id AND a.state<>'released'
     ) peak WHERE v.id=ANY($1)`,
    [venues],
  );
  assert.equal(rows.length, 3);

  for (const { max, n } of rows) assert.ok(n > 0 && n <= max, `${n} of ${max}`);

  const { rows: stats } = await pool.query(
    "SELECT deadlocks::int FROM pg_stat_database WHERE datname=current_database()",
  );
  assert.equal(stats[0].deadlocks, 0);
});

test("the overlap lookup stays on its indexes with 200,000 reservations", async (t) => {
  const venue = await hall(500);
  const made = await booking([at(venue, "2099-01-01")]);

  // 200 venues with 1,000 events each over about three years. One day may hold
  // one slot per venue, so 1,000 days are shared by all the venues.
  await pool.query(
    `WITH copies AS (
       SELECT gen_random_uuid() id, gen_random_uuid() version FROM generate_series(1,199)
     ), roots AS (
       INSERT INTO venues (id, organizer_id, slug, current_version_id, max_simultaneous_events)
       SELECT id, $1, id::text, version, 500 FROM copies RETURNING id, current_version_id
     )
     INSERT INTO venue_versions (id, organizer_id, venue_id, version_no, name, max_guests, published_at)
     SELECT current_version_id, $1, id, 1, 'Large', 300, now() FROM roots`,
    [testOrganizerId],
  );
  await pool.query(
    `INSERT INTO event_days (booking_request_id, event_date, status, starts_at, ends_at)
     SELECT $1, date '2090-01-01' + n, 'scheduled',
       timestamptz '2090-01-01 08:00Z' + n * interval '1 day',
       timestamptz '2090-01-01 12:00Z' + n * interval '1 day'
     FROM generate_series(1,1000) n`,
    [made.id],
  );
  await pool.query(
    `INSERT INTO venue_reservations (organizer_id, booking_request_id, event_day_id, venue_id,
       venue_version_id, occupied_start, occupied_end, setup_minutes, cleanup_minutes, state)
     SELECT $1, $2, d.id, v.id, v.current_version_id, d.starts_at, d.ends_at, 0, 0, 'secured'
     FROM event_days d CROSS JOIN venues v
     WHERE d.booking_request_id=$2 AND d.status='scheduled' AND v.max_simultaneous_events=500`,
    [testOrganizerId, made.id],
  );
  await pool.query("ANALYZE venue_reservations");

  const proposed = Array.from({ length: 14 }, (_, index) => {
    const start = Date.parse("2090-06-01T09:00:00Z") + index * 30 * 86_400_000;

    return {
      venueId: venue,
      eventDayId: randomUUID(),
      start: new Date(start),
      end: new Date(start + 7_200_000),
    };
  });

  let statement: { sql: string; parameters: readonly unknown[] } | undefined;
  const { Kysely, PostgresDialect } = await import("kysely");

  const logged = new Kysely<import("../../src/db/types.js").DB>({
    dialect: new PostgresDialect({ pool }),
    log: ({ query }) => {
      if (query.sql.includes("venue_reservations")) statement = query;
    },
  });

  const timings: number[] = [];

  for (let run = 0; run < 30; run += 1) {
    const started = performance.now();
    await logged
      .transaction()
      .execute((trx) => findVenueConflict(trx, testOrganizerId, proposed));
    timings.push(performance.now() - started);
  }

  timings.sort((a, b) => a - b);
  const { rows } = await pool.query(
    `EXPLAIN (ANALYZE, BUFFERS) ${statement!.sql}`,
    [...statement!.parameters],
  );

  const explained = rows.map((row) => row["QUERY PLAN"]).join("\n");

  t.diagnostic(
    `14 days against 200,000 slots: median ${timings[15]!.toFixed(1)} ms, slowest ${timings[29]!.toFixed(1)} ms\n${explained}`,
  );
  assert.doesNotMatch(explained, /Seq Scan/);
  assert.match(
    explained,
    /venue_reservations_(interval|organizer_venue|active_day_venue)/,
  );
});
