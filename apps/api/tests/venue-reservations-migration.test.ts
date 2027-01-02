import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { DB } from "../src/db/types.js";
import { findVenueConflict } from "../src/services/venue-reservations/availability.js";
import {
  reserveBookingSlots,
  VenueUnavailableError,
} from "../src/services/venue-reservations/booking-slots.js";
import { testDatabaseUrl } from "./helpers/set-test-config.js";

const migrationName = "20270102120000_venue_reservations";

test("venue reservation migration backfills and protects tenant storage", async (t) => {
  const adminUrl = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(adminUrl.hostname));
  const admin = new Pool({ connectionString: adminUrl.href });
  const name = `em_venue_reservations_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = name;
  const db = new Pool({ connectionString: url.href });

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const root = new URL("../prisma/migrations/", import.meta.url);

    const migrations = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const migration of migrations.filter((entry) => entry < migrationName))
      await db.query(
        await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
      );

    const one = (
      await db.query(
        "INSERT INTO organizers (slug, name) VALUES ('one', 'One') RETURNING id",
      )
    ).rows[0].id;
    const two = (
      await db.query(
        "INSERT INTO organizers (slug, name) VALUES ('two', 'Two') RETURNING id",
      )
    ).rows[0].id;
    const user = (
      await db.query(
        "INSERT INTO users (email, password_hash) VALUES ('fixture@example.test', 'fixture') RETURNING id",
      )
    ).rows[0].id;
    const venue = randomUUID(),
      version = randomUUID();
    await db.query(
      `WITH v AS (
      INSERT INTO venues (id, organizer_id, slug, current_version_id) VALUES ($1,$2,'hall',$3) RETURNING id, organizer_id
    ) INSERT INTO venue_versions (id, organizer_id, venue_id, version_no, name, max_guests, setup_minutes, cleanup_minutes)
      SELECT $3, organizer_id, id, 1, 'Hall', 100, 15, 30 FROM v`,
      [venue, one, version],
    );
    const booking = (
      await db.query(
        "INSERT INTO booking_requests (organizer_id,customer_id,time_zone) VALUES ($1,$2,'UTC') RETURNING id",
        [one, user],
      )
    ).rows[0].id;
    const otherBooking = (
      await db.query(
        "INSERT INTO booking_requests (organizer_id,customer_id,time_zone) VALUES ($1,$2,'UTC') RETURNING id",
        [two, user],
      )
    ).rows[0].id;
    const quote = (
      await db.query(
        "INSERT INTO booking_quotations (booking_request_id,version,created_by) VALUES ($1,1,$2) RETURNING id",
        [booking, user],
      )
    ).rows[0].id;
    await db.query(
      `INSERT INTO booking_payments (organizer_id,booking_request_id,booking_quotation_id,amount_minor,currency,status,checkout_expires_at,paid_at,xendit_payment_id)
      VALUES ($1,$2,$3,100,'PHP','paid',now(),now(),'payment')`,
      [one, booking, quote],
    );

    const insertDay = async (
      date: string,
      status: string,
      selected: boolean,
      times = true,
      kind = "separate",
    ) => {
      const day = (
        await db.query(
          `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
        VALUES ($1,$2,$3,CASE WHEN $4 THEN ($2::date + time '23:00') AT TIME ZONE 'UTC' END,
        CASE WHEN $4 THEN (($2::date + 1) + time '00:00') AT TIME ZONE 'UTC' END,$5) RETURNING id`,
          [booking, date, status, times, selected ? kind : "none"],
        )
      ).rows[0].id;

      if (selected)
        await db.query(
          "INSERT INTO event_days_venue (event_day_id,venue_id,venue_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
          [day, venue, version],
        );

      return day;
    };

    const scheduled = await insertDay("2030-01-01", "scheduled", true);
    const overlapBooking = (
      await db.query(
        "INSERT INTO booking_requests (organizer_id,customer_id,time_zone) VALUES ($1,$2,'UTC') RETURNING id",
        [one, user],
      )
    ).rows[0].id;
    const overlapDay = (
      await db.query(
        `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
      VALUES ($1,'2030-01-01','scheduled','2030-01-01 23:00Z','2030-01-02 00:00Z','separate') RETURNING id`,
        [overlapBooking],
      )
    ).rows[0].id;
    await db.query(
      "INSERT INTO event_days_venue (event_day_id,venue_id,venue_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
      [overlapDay, venue, version],
    );
    const included = await insertDay(
      "2030-01-02",
      "scheduled",
      true,
      true,
      "included",
    );
    const packageId = randomUUID(),
      packageVersion = randomUUID();
    await db.query(
      `WITH p AS (
      INSERT INTO packages (id,organizer_id,slug,current_version_id) VALUES ($1,$2,'package',$3) RETURNING id,organizer_id
    ) INSERT INTO package_versions (id,organizer_id,package_id,version_no,name,max_guests,price,venue_id,venue_version_id)
      SELECT $3,organizer_id,id,1,'Package',100,1000,$4,$5 FROM p`,
      [packageId, one, packageVersion, venue, version],
    );
    await db.query(
      "INSERT INTO package_version_venues (organizer_id,package_version_id,venue_id,venue_version_id,sort_order) VALUES ($1,$2,$3,$4,0)",
      [one, packageVersion, venue, version],
    );
    await db.query(
      "INSERT INTO event_days_package (event_day_id,package_id,package_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
      [included, packageId, packageVersion],
    );
    const paid = await insertDay("2030-01-03", "requested", true);
    const missing = await insertDay("2030-01-04", "requested", true, false);
    await insertDay("2030-01-05", "cancelled", true);
    await insertDay("2030-01-06", "postponed", true);
    await insertDay("2030-01-07", "scheduled", false);
    await assert.rejects(db.query("SELECT * FROM venue_reservations"), {
      code: "42P01",
    });
    await db.query(
      await readFile(new URL(`${migrationName}/migration.sql`, root), "utf8"),
    );
    await t.test(
      "backfill uses selected pinned venue and UTC buffers",
      async () => {
        const { rows } = await db.query(
          "SELECT event_day_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes FROM venue_reservations ORDER BY occupied_start",
        );
        assert.deepEqual(
          new Set(rows.slice(0, 2).map((row) => row.event_day_id)),
          new Set([scheduled, overlapDay]),
        );
        assert.deepEqual(
          rows.slice(2).map((row) => row.event_day_id),
          [included, paid],
        );
        assert.equal(
          rows[0].occupied_start.toISOString(),
          "2030-01-01T22:45:00.000Z",
        );
        assert.equal(
          rows[0].occupied_end.toISOString(),
          "2030-01-02T00:30:00.000Z",
        );
        assert.equal(rows[0].setup_minutes, 15);
        assert.equal(rows[0].cleanup_minutes, 30);
        await db.query(
          "SELECT backfill_venue_reservations(); SELECT backfill_venue_reservations()",
        );
        assert.equal(
          (await db.query("SELECT count(*)::int AS n FROM venue_reservations"))
            .rows[0].n,
          4,
        );
      },
    );
    await t.test(
      "availability lookup scopes venues and counts overlapping slots",
      async () => {
        const kysely = new Kysely<DB>({
          dialect: new PostgresDialect({ pool: db }),
        });
        const candidate = {
          venueId: venue,
          eventDayId: missing,
          start: new Date("2030-01-01T23:00:00Z"),
          end: new Date("2030-01-01T23:30:00Z"),
        };

        await db.query(
          "UPDATE venues SET max_simultaneous_events=2 WHERE id=$1",
          [venue],
        );

        const full = await kysely
          .transaction()
          .execute((trx) => findVenueConflict(trx, one, [candidate]));

        assert.equal(full?.taken, 2);
        assert.equal(full?.limit, 2);

        assert.equal(full?.requested, 1);
        // The two events end their cleanup at 00:30, so the next one may start.
        assert.equal(
          await kysely.transaction().execute((trx) =>
            findVenueConflict(trx, one, [
              {
                ...candidate,
                start: new Date("2030-01-02T00:30:00Z"),
                end: new Date("2030-01-02T01:30:00Z"),
              },
            ]),
          ),
          null,
        );
        await assert.rejects(
          kysely
            .transaction()
            .execute((trx) => findVenueConflict(trx, two, [candidate])),
          /Venue does not belong/,
        );
        await db.query(
          "UPDATE venues SET max_simultaneous_events=NULL WHERE id=$1",
          [venue],
        );
        assert.equal(
          await kysely
            .transaction()
            .execute((trx) => findVenueConflict(trx, one, [candidate])),
          null,
        );
      },
    );
    await t.test(
      "concurrent transactions serialize on the last venue slot",
      { timeout: 15000 },
      async () => {
        const kysely = new Kysely<DB>({
          dialect: new PostgresDialect({ pool: db }),
        });
        const bookings = [booking, overlapBooking];
        const days: string[] = [];

        for (const bookingId of bookings) {
          const row = await db.query(
            `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
           VALUES ($1,'2040-01-01','requested','2040-01-01 10:00Z','2040-01-01 11:00Z','separate') RETURNING id`,
            [bookingId],
          );
          days.push(row.rows[0].id);
        }

        await db.query(
          "UPDATE venues SET max_simultaneous_events=1 WHERE id=$1",
          [venue],
        );
        let firstReady!: () => void;
        let secondReady!: () => void;

        const firstHasLock = new Promise<void>((resolve) => {
          firstReady = resolve;
        });

        const secondStarted = new Promise<void>((resolve) => {
          secondReady = resolve;
        });

        const reserve = (index: number) =>
          kysely.transaction().execute(async (trx) => {
            await trx
              .selectFrom("booking_requests")
              .select("id")
              .where("id", "=", bookings[index]!)
              .forUpdate()
              .executeTakeFirstOrThrow();
            await trx
              .selectFrom("event_days")
              .select("id")
              .where("id", "=", days[index]!)
              .forUpdate()
              .executeTakeFirstOrThrow();

            if (index === 1) {
              await firstHasLock;
              secondReady();
            }

            const candidate = {
              venueId: venue,
              eventDayId: days[index]!,
              start: new Date("2040-01-01T10:00:00Z"),
              end: new Date("2040-01-01T11:00:00Z"),
            };
            const conflict = await findVenueConflict(trx, one, [candidate]);

            if (index === 0) {
              firstReady();
              await secondStarted;
            }

            if (conflict) return false;

            await trx
              .insertInto("venue_reservations")
              .values({
                organizer_id: one,
                booking_request_id: bookings[index]!,
                event_day_id: days[index]!,
                venue_id: venue,
                venue_version_id: version,
                occupied_start: candidate.start,
                occupied_end: candidate.end,
                setup_minutes: 0,
                cleanup_minutes: 0,
                state: "secured",
                hold_deadline: null,
                booking_payment_id: null,
                release_reason: null,
              })
              .execute();

            return true;
          });

        assert.deepEqual(await Promise.all([reserve(0), reserve(1)]), [
          true,
          false,
        ]);
        await db.query(
          "DELETE FROM venue_reservations WHERE event_day_id = ANY($1::uuid[])",
          [days],
        );
        await db.query("DELETE FROM event_days WHERE id = ANY($1::uuid[])", [
          days,
        ]);
        await db.query(
          "UPDATE venues SET max_simultaneous_events=NULL WHERE id=$1",
          [venue],
        );
      },
    );
    await t.test(
      "booking slots snapshot buffers and roll back payment on conflict",
      async () => {
        const kysely = new Kysely<DB>({
          dialect: new PostgresDialect({ pool: db }),
        });
        const newBooking = (
          await db.query(
            "INSERT INTO booking_requests (organizer_id,customer_id,time_zone) VALUES ($1,$2,'UTC') RETURNING id",
            [one, user],
          )
        ).rows[0].id;
        const day = (
          await db.query(
            `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
         VALUES ($1,'2030-01-01','requested','2030-01-01 23:00Z','2030-01-02 00:00Z','separate') RETURNING id`,
            [newBooking],
          )
        ).rows[0].id;
        await db.query(
          "INSERT INTO event_days_venue (event_day_id,venue_id,venue_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
          [day, venue, version],
        );
        const newQuote = (
          await db.query(
            "INSERT INTO booking_quotations (booking_request_id,version,created_by) VALUES ($1,1,$2) RETURNING id",
            [newBooking, user],
          )
        ).rows[0].id;
        const deadline = new Date("2040-01-01T00:00:00Z");

        const reserve = () =>
          kysely.transaction().execute(async (trx) => {
            await trx
              .selectFrom("booking_requests")
              .select("id")
              .where("id", "=", newBooking)
              .forUpdate()
              .executeTakeFirstOrThrow();
            await trx
              .selectFrom("event_days")
              .select("id")
              .where("id", "=", day)
              .forUpdate()
              .executeTakeFirstOrThrow();
            const payment = await trx
              .insertInto("booking_payments")
              .values({
                organizer_id: one,
                booking_request_id: newBooking,
                booking_quotation_id: newQuote,
                amount_minor: "100",
                currency: "PHP",
                checkout_expires_at: deadline,
              })
              .returning("id")
              .executeTakeFirstOrThrow();
            await reserveBookingSlots(trx, one, newBooking, {
              state: "held",
              paymentId: payment.id,
              deadline,
            });

            return payment.id;
          });

        await db.query(
          "UPDATE venues SET max_simultaneous_events=1 WHERE id=$1",
          [venue],
        );
        await assert.rejects(reserve(), VenueUnavailableError);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM booking_payments WHERE booking_request_id=$1",
              [newBooking],
            )
          ).rows[0].n,
          0,
        );
        await db.query(
          "UPDATE venues SET max_simultaneous_events=NULL WHERE id=$1",
          [venue],
        );
        const paymentId = await reserve();
        const held = (
          await db.query(
            "SELECT * FROM venue_reservations WHERE event_day_id=$1",
            [day],
          )
        ).rows[0];
        assert.equal(held.booking_payment_id, paymentId);
        assert.equal(
          held.occupied_start.toISOString(),
          "2030-01-01T22:45:00.000Z",
        );
        assert.equal(
          held.occupied_end.toISOString(),
          "2030-01-02T00:30:00.000Z",
        );
        assert.equal(held.hold_deadline.toISOString(), deadline.toISOString());
        await db.query("DELETE FROM venue_reservations WHERE event_day_id=$1", [
          day,
        ]);
        await db.query(
          "UPDATE booking_payments SET status='canceled' WHERE id=$1",
          [paymentId],
        );
        await db.query("DELETE FROM event_days WHERE id=$1", [day]);
      },
    );
    await t.test(
      "constraints and tenant references reject invalid rows",
      async () => {
        await assert.rejects(
          db.query("UPDATE venues SET max_simultaneous_events=0 WHERE id=$1", [
            venue,
          ]),
          { code: "23514" },
        );
        await assert.rejects(
          db.query("UPDATE venues SET max_simultaneous_events=-1 WHERE id=$1", [
            venue,
          ]),
          { code: "23514" },
        );
        await db.query(
          "UPDATE venues SET max_simultaneous_events=2147483647 WHERE id=$1",
          [venue],
        );
        await db.query(
          "UPDATE venues SET max_simultaneous_events=1 WHERE id=$1",
          [venue],
        );
        const id = (await db.query("SELECT id FROM venue_reservations LIMIT 1"))
          .rows[0].id;

        for (const set of [
          "occupied_end=occupied_start",
          "setup_minutes=-1",
          "cleanup_minutes=-1",
          "state='held'",
          "state='released'",
          "state='invalid'",
        ])
          await assert.rejects(
            db.query(`UPDATE venue_reservations SET ${set} WHERE id=$1`, [id]),
            { code: "23514" },
          );

        await assert.rejects(
          db.query(
            "UPDATE venue_reservations SET organizer_id=$1 WHERE id=$2",
            [two, id],
          ),
          { code: "23503" },
        );
        await assert.rejects(
          db.query(
            "UPDATE venue_reservations SET booking_request_id=$1 WHERE id=$2",
            [otherBooking, id],
          ),
          { code: "23503" },
        );
        await assert.rejects(
          db.query(
            `INSERT INTO venue_reservations (organizer_id,booking_request_id,event_day_id,venue_id,venue_version_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes,state)
        SELECT organizer_id,booking_request_id,event_day_id,venue_id,venue_version_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes,'secured' FROM venue_reservations WHERE id=$1`,
            [id],
          ),
          { code: "23505" },
        );
      },
    );
    await t.test("held and released states require their details", async () => {
      const payment = (
        await db.query(
          "SELECT id FROM booking_payments WHERE booking_request_id=$1",
          [booking],
        )
      ).rows[0].id;
      const insert = `INSERT INTO venue_reservations (organizer_id,booking_request_id,event_day_id,venue_id,venue_version_id,occupied_start,occupied_end,setup_minutes,cleanup_minutes,state,hold_deadline,booking_payment_id,release_reason)
        VALUES ($1,$2,$3,$4,$5,'2030-01-04 10:00Z','2030-01-04 11:00Z',0,0,$6,$7,$8,$9) RETURNING id`;
      const args = [one, booking, missing, venue, version];
      const otherQuote = (
        await db.query(
          "INSERT INTO booking_quotations (booking_request_id,version,created_by) VALUES ($1,1,$2) RETURNING id",
          [otherBooking, user],
        )
      ).rows[0].id;
      const otherPayment = (
        await db.query(
          `INSERT INTO booking_payments (organizer_id,booking_request_id,booking_quotation_id,amount_minor,currency,status,checkout_expires_at,paid_at,xendit_payment_id)
         VALUES ($1,$2,$3,100,'PHP','paid',now(),now(),'other-payment') RETURNING id`,
          [two, otherBooking, otherQuote],
        )
      ).rows[0].id;
      await assert.rejects(
        db.query(insert, [...args, "held", new Date(), otherPayment, null]),
        { code: "23503" },
      );
      await assert.rejects(
        db.query(insert, [...args, "held", null, payment, null]),
        { code: "23514" },
      );
      await assert.rejects(
        db.query(insert, [...args, "held", new Date(), null, null]),
        { code: "23514" },
      );
      await assert.rejects(
        db.query(insert, [...args, "released", null, null, " "]),
        { code: "23514" },
      );
      const held = (
        await db.query(insert, [...args, "held", new Date(), payment, null])
      ).rows[0].id;
      await assert.rejects(
        db.query(
          "UPDATE venue_reservations SET hold_deadline=hold_deadline + interval '1 minute' WHERE id=$1",
          [held],
        ),
        { code: "23514" },
      );
      await db.query(
        "UPDATE venue_reservations SET state='released',release_reason='expired' WHERE id=$1",
        [held],
      );
      await assert.rejects(
        db.query(
          "UPDATE venue_reservations SET release_reason='other' WHERE id=$1",
          [held],
        ),
        { code: "23514" },
      );
      await assert.rejects(
        db.query(
          "UPDATE venue_reservations SET state='held',release_reason=NULL WHERE id=$1",
          [held],
        ),
        { code: "23514" },
      );
      await db.query("DELETE FROM venue_reservations WHERE id=$1", [held]);
    });
    await t.test(
      "client roles cannot read reservations or invoke backfill",
      async () => {
        for (const role of ["anon", "authenticated"]) {
          assert.equal(
            (
              await db.query(
                "SELECT has_table_privilege($1,'public.venue_reservations','SELECT') AS allowed",
                [role],
              )
            ).rows[0].allowed,
            false,
          );
          assert.equal(
            (
              await db.query(
                "SELECT has_function_privilege($1,'public.backfill_venue_reservations()','EXECUTE') AS allowed",
                [role],
              )
            ).rows[0].allowed,
            false,
          );
        }

        assert.equal(
          (
            await db.query(
              "SELECT relrowsecurity FROM pg_class WHERE oid='public.venue_reservations'::regclass",
            )
          ).rows[0].relrowsecurity,
          true,
        );
      },
    );
    await t.test(
      "rerun reconciles changed legacy days and null buffers",
      async () => {
        const emptyVenue = randomUUID(),
          emptyVersion = randomUUID();
        await db.query(
          `WITH v AS (
        INSERT INTO venues (id,organizer_id,slug,current_version_id) VALUES ($1,$2,'empty',$3) RETURNING id,organizer_id
      ) INSERT INTO venue_versions (id,organizer_id,venue_id,version_no,name,max_guests)
        SELECT $3,organizer_id,id,1,'Empty',100 FROM v`,
          [emptyVenue, one, emptyVersion],
        );
        const day = (
          await db.query(
            `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
        VALUES ($1,'2030-01-08','scheduled','2030-01-08 12:00Z','2030-01-08 13:00Z','separate') RETURNING id`,
            [booking],
          )
        ).rows[0].id;
        await db.query(
          "INSERT INTO event_days_venue (event_day_id,venue_id,venue_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
          [day, emptyVenue, emptyVersion],
        );
        await db.query("UPDATE event_days SET status='cancelled' WHERE id=$1", [
          included,
        ]);
        await db.query(
          "SELECT backfill_venue_reservations(); SELECT backfill_venue_reservations()",
        );
        const rows = (
          await db.query(
            "SELECT event_day_id,setup_minutes,cleanup_minutes FROM venue_reservations",
          )
        ).rows;
        assert.equal(
          rows.some((row) => row.event_day_id === included),
          false,
        );

        const added = rows.find((row) => row.event_day_id === day);

        assert.equal(added.setup_minutes, 0);
        assert.equal(added.cleanup_minutes, 0);
      },
    );
    await t.test(
      "audit detects peak overlap and unresolved checkout",
      async () => {
        const second = (
          await db.query(
            "INSERT INTO booking_requests (organizer_id,customer_id,time_zone) VALUES ($1,$2,'UTC') RETURNING id",
            [one, user],
          )
        ).rows[0].id;
        const day = (
          await db.query(
            `INSERT INTO event_days (booking_request_id,event_date,status,starts_at,ends_at,venue_kind)
        VALUES ($1,'2030-01-01','scheduled','2030-01-01 23:00Z','2030-01-02 00:00Z','included') RETURNING id`,
            [second],
          )
        ).rows[0].id;
        await db.query(
          "INSERT INTO event_days_venue (event_day_id,venue_id,venue_version_id,added_by) VALUES ($1,$2,$3,'organizer')",
          [day, venue, version],
        );
        const secondQuote = (
          await db.query(
            "INSERT INTO booking_quotations (booking_request_id,version,created_by) VALUES ($1,1,$2) RETURNING id",
            [second, user],
          )
        ).rows[0].id;
        const pending = (
          await db.query(
            `INSERT INTO booking_payments (organizer_id,booking_request_id,booking_quotation_id,amount_minor,currency,checkout_expires_at)
        VALUES ($1,$2,$3,100,'PHP',now()-interval '1 hour') RETURNING id`,
            [one, second, secondQuote],
          )
        ).rows[0].id;
        await db.query("SELECT backfill_venue_reservations()");
        const audit = await readFile(
          new URL("../prisma/venue-reservations-audit.sql", import.meta.url),
          "utf8",
        );
        const rows = (await db.query(audit)).rows;
        assert.deepEqual(
          rows.find((row) => row.category === "venues_over_limit").ids,
          [venue],
        );
        assert.deepEqual(
          rows.find((row) => row.category === "pending_checkout_sessions").ids,
          [pending],
        );
      },
    );
    await t.test(
      "removing a requested day preserves existing delete behavior",
      async () => {
        await db.query("DELETE FROM event_days WHERE id=$1", [paid]);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS count FROM venue_reservations WHERE event_day_id=$1",
              [paid],
            )
          ).rows[0].count,
          0,
        );
      },
    );
    await t.test(
      "audit finds paid days without times and unset venues",
      async () => {
        await db.query(
          "UPDATE venues SET max_simultaneous_events=NULL WHERE id=$1",
          [venue],
        );
        const audit = await readFile(
          new URL("../prisma/venue-reservations-audit.sql", import.meta.url),
          "utf8",
        );
        const { rows } = await db.query(audit);
        assert.deepEqual(
          rows.find((row) => row.category === "paid_days_missing_times").ids,
          [missing],
        );
        assert.ok(
          rows
            .find((row) => row.category === "venues_without_limit")
            .ids.includes(venue),
        );
      },
    );
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
