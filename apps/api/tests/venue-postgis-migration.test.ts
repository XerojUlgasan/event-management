import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import {
  provisionTestOrganizer,
  testOrganizerId,
} from "./helpers/test-organizer.js";

const migration = "20270101100000_venue_postgis_location";

test("PostGIS upgrade retains historical venue pins, address-only versions and version protection", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const database = `em_venue_postgis_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let pool: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    pool = new Pool({ ...connection, database });

    const root = new URL("../prisma/migrations/", import.meta.url);

    const priorMigrations = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name < migration)
      .map((entry) => entry.name)
      .sort();

    for (const name of priorMigrations)
      await pool.query(
        await readFile(new URL(`${name}/migration.sql`, root), "utf8"),
      );

    await provisionTestOrganizer(pool);
    await pool.query(
      "CREATE SCHEMA spatial; CREATE EXTENSION postgis WITH SCHEMA spatial;",
    );
    const venueId = randomUUID();
    const legacyId = randomUUID();
    const pinnedId = randomUUID();
    await pool.query(
      `WITH venue AS (
         INSERT INTO venues (id, organizer_id, slug, current_version_id)
         VALUES ($1, $2, 'migration-venue', $4)
         RETURNING id, organizer_id
       )
       INSERT INTO venue_versions (venue_id, organizer_id, id, version_no, name, location, latitude, longitude, max_guests)
       SELECT venue.id, venue.organizer_id, entry.*, 100
       FROM venue CROSS JOIN (VALUES
         ($3::uuid, 1, 'Venue', 'Original street', NULL::float8, NULL::float8),
         ($4::uuid, 2, 'Venue', 'New entrance', 14.117, 120.97)
       ) AS entry(id, version_no, name, location, latitude, longitude)`,
      [venueId, testOrganizerId, legacyId, pinnedId],
    );

    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );
    const { rows } = await pool.query(
      `SELECT id, location, public.venue_pin_coordinates(location_point) AS pin
       FROM venue_versions WHERE venue_id = $1 ORDER BY version_no`,
      [venueId],
    );
    assert.deepEqual(rows, [
      { id: legacyId, location: "Original street", pin: null },
      {
        id: pinnedId,
        location: "New entrance",
        pin: { latitude: 14.117, longitude: 120.97 },
      },
    ]);
    const { rows: columns } = await pool.query(
      `SELECT format_type(atttypid, atttypmod) AS type
       FROM pg_attribute WHERE attrelid = 'public.venue_versions'::regclass
         AND attname IN ('latitude', 'longitude', 'location_point') AND NOT attisdropped`,
    );
    assert.deepEqual(columns, [{ type: "spatial.geography(Point,4326)" }]);
    await assert.rejects(
      pool.query(
        "UPDATE venue_versions SET location = 'Changed' WHERE id = $1",
        [pinnedId],
      ),
      { code: "23514", message: "Catalog versions are immutable" },
    );
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
