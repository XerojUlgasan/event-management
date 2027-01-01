import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { testDatabaseUrl } from "./helpers/set-test-config.js";

test("day venue and request storage preserve constraints and decision scope", async (t) => {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  const admin = new Pool({ connectionString: url.href });
  const database = `em_venue_schema_${randomUUID().replaceAll("-", "")}`;
  url.pathname = database;
  const db = new Pool({ connectionString: url.href });

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    const root = new URL("../prisma/migrations/", import.meta.url);

    const migrations = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const migration of migrations) {
      await db.query(
        await readFile(
          new URL(`${migration.name}/migration.sql`, root),
          "utf8",
        ),
      );
    }

    const organizer = (
      await db.query(
        "INSERT INTO organizers (slug, name) VALUES ('venue-test', 'Venue test') RETURNING id",
      )
    ).rows[0].id;
    const user = (
      await db.query(
        "INSERT INTO users (email, password_hash) VALUES ('venue-test@example.test', 'fixture') RETURNING id",
      )
    ).rows[0].id;
    const booking = (
      await db.query(
        "INSERT INTO booking_requests (organizer_id, customer_id) VALUES ($1, $2) RETURNING id",
        [organizer, user],
      )
    ).rows[0].id;
    const otherBooking = (
      await db.query(
        "INSERT INTO booking_requests (organizer_id, customer_id) VALUES ($1, $2) RETURNING id",
        [organizer, user],
      )
    ).rows[0].id;
    const day = (
      await db.query(
        "INSERT INTO event_days (booking_request_id, event_date) VALUES ($1, '2030-01-01') RETURNING id",
        [booking],
      )
    ).rows[0].id;
    const otherDay = (
      await db.query(
        "INSERT INTO event_days (booking_request_id, event_date) VALUES ($1, '2030-01-02') RETURNING id",
        [otherBooking],
      )
    ).rows[0].id;

    const reject = async (sql: string, values: unknown[], code: string) => {
      await assert.rejects(
        db.query(sql, values),
        (error: { code?: string }) => error.code === code,
      );
    };

    await db.query(
      "UPDATE event_days SET venue_kind = NULL, customer_venue_name = NULL, customer_venue_address = NULL, customer_venue_instructions = NULL WHERE id = $1",
      [day],
    );
    await db.query("UPDATE event_days SET venue_kind = 'none' WHERE id = $1", [
      day,
    ]);
    await reject(
      "UPDATE event_days SET venue_kind = NULL, customer_venue_name = 'Hall', customer_venue_address = 'Address' WHERE id = $1",
      [day],
      "23514",
    );
    await reject(
      "UPDATE event_days SET venue_kind = 'invalid' WHERE id = $1",
      [day],
      "23514",
    );
    await reject(
      "UPDATE event_days SET venue_kind = 'customer_provided' WHERE id = $1",
      [day],
      "23514",
    );
    await reject(
      "UPDATE event_days SET venue_kind = 'help_requested', customer_venue_name = 'Private' WHERE id = $1",
      [day],
      "23514",
    );
    await reject(
      "UPDATE event_days SET venue_kind = 'customer_provided', customer_venue_name = ' ', customer_venue_address = 'Address' WHERE id = $1",
      [day],
      "23514",
    );
    await db.query(
      "UPDATE event_days SET venue_kind = 'customer_provided', customer_venue_name = 'Hall', customer_venue_address = 'Address' WHERE id = $1",
      [day],
    );
    const before = (
      await db.query("SELECT event_day_decision_scope($1) AS scope", [day])
    ).rows[0].scope;
    await db.query(
      "UPDATE event_days SET customer_venue_address = 'New address' WHERE id = $1",
      [day],
    );
    const after = (
      await db.query("SELECT event_day_decision_scope($1) AS scope", [day])
    ).rows[0].scope;
    assert.notDeepEqual(after, before);
    assert.equal(after.customerVenueAddress, "New address");
    await db.query(
      "UPDATE event_days SET venue_kind = 'help_requested', customer_venue_name = NULL, customer_venue_address = NULL WHERE id = $1",
      [day],
    );

    const insert =
      "INSERT INTO event_day_change_requests (booking_request_id, event_day_id, source_day_updated_at, kind, payload, requested_by) VALUES ($1, $2, now(), $3, $4, $5)";
    await reject(insert, [booking, day, "cancel", {}, randomUUID()], "23503");
    await reject(insert, [booking, otherDay, "cancel", {}, user], "23503");
    await reject(insert, [booking, day, "reschedule", {}, user], "23514");
    await reject(
      insert,
      [booking, day, "service_change", { changes: [] }, user],
      "23514",
    );
    await reject(
      insert,
      [
        booking,
        day,
        "venue_change",
        {
          venueKind: "catalog",
          venueId: randomUUID(),
          customerVenue: { name: "Hall", address: "Address" },
        },
        user,
      ],
      "23514",
    );
    await reject(
      insert,
      [
        booking,
        day,
        "venue_change",
        {
          venueKind: "customer_provided",
          customerVenue: { name: "  ", address: "Address" },
        },
        user,
      ],
      "23514",
    );

    for (const [kind, payload] of [
      ["cancel", {}],
      ["reschedule", { proposedDate: "2030-01-03" }],
      [
        "service_change",
        { changes: [{ op: "remove", serviceLineId: randomUUID() }] },
      ],
      ["venue_change", { venueKind: "catalog", venueId: randomUUID() }],
    ] as const) {
      await db.query(insert, [otherBooking, otherDay, kind, payload, user]);
      await db.query(
        "UPDATE event_day_change_requests SET status = 'declined', decided_at = now(), decided_by = $1 WHERE event_day_id = $2 AND status = 'pending'",
        [user, otherDay],
      );
    }

    await db.query(insert, [
      booking,
      day,
      "venue_change",
      {
        venueKind: "customer_provided",
        customerVenue: { name: "Hall", address: "Address" },
      },
      user,
    ]);
    await reject(insert, [booking, day, "cancel", {}, user], "23505");
    await reject(
      "UPDATE event_day_change_requests SET status = 'approved' WHERE event_day_id = $1",
      [day],
      "23514",
    );
    const permissions = await db.query(
      "SELECT relrowsecurity FROM pg_class WHERE oid = 'public.event_day_change_requests'::regclass",
    );
    assert.equal(permissions.rows[0].relrowsecurity, true);
    const roles = await db.query<{ rolname: string }>(
      "SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')",
    );

    for (const role of ["anon", "authenticated"]) {
      await t.test(
        `${role} cannot select change requests`,
        {
          skip: roles.rows.some((row) => row.rolname === role)
            ? false
            : "Role absent",
        },
        async () => {
          const result = await db.query<{ granted: boolean }>(
            "SELECT has_table_privilege($1, 'public.event_day_change_requests', 'SELECT') AS granted",
            [role],
          );
          assert.equal(result.rows[0].granted, false);
        },
      );
    }
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
