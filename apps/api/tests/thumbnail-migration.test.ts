import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool, type QueryResult } from "pg";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";

test("thumbnail migrations replay in order and retain media foreign keys", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const database = `em_thumbnail_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let pool: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    pool = new Pool({ ...connection, database, options: testOrganizerOptions });
    const root = new URL("../prisma/migrations/", import.meta.url);

    for (const entry of (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await pool.query(
        await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
      );
    }

    await provisionTestOrganizer(pool);

    for (const table of ["packages", "services", "venues"]) {
      const thumbnailIndex =
        table === "venues"
          ? "venues_organizer_id_thumbnail_media_id_idx"
          : `${table}_thumbnail_media_id_idx`;
      const foreignKey: QueryResult<{ target: string; confdeltype: string }> =
        await pool.query(
          "SELECT confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2",
          [table, `${table}_organizer_id_thumbnail_media_id_fkey`],
        );
      assert.deepEqual(foreignKey.rows, [
        { target: "media_assets", confdeltype: "n" },
      ]);
      assert.equal(
        (
          await pool.query("SELECT to_regclass($1)::text AS name", [
            thumbnailIndex,
          ])
        ).rows[0].name,
        thumbnailIndex,
      );
    }

    await pool.query(
      "INSERT INTO packages(name,slug,max_guests,price) VALUES ('Package','package',100,1000)",
    );
    await pool.query(
      "INSERT INTO services(name,slug,description) VALUES ('Service','service','Description')",
    );
    await pool.query("INSERT INTO venues(name,slug) VALUES ('Venue','venue')");
    const otherOrganizer = randomUUID();
    await pool.query(
      "INSERT INTO organizers(id,slug,name) VALUES ($1,'other-organizer','Other Organizer')",
      [otherOrganizer],
    );
    await pool.query(
      "INSERT INTO venues(organizer_id,name,slug) VALUES ($1,'Other venue','venue')",
      [otherOrganizer],
    );
    await assert.rejects(
      pool.query("INSERT INTO venues(name,slug) VALUES ('Duplicate','venue')"),
      { code: "23505" },
    );
    await assert.rejects(
      pool.query(
        "INSERT INTO venues(name,slug,max_guests) VALUES ('Invalid','invalid',0)",
      ),
      { code: "23514" },
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO venues(name,slug,canvas) VALUES ('Invalid','invalid','{}')`,
      ),
      { code: "23514" },
    );
    const mediaId = (
      await pool.query<{ id: string }>(
        "INSERT INTO media_assets(kind,source,url) VALUES('image','sample','/images/wedding.jpg') RETURNING id",
      )
    ).rows[0].id;

    for (const table of ["packages", "services", "venues"]) {
      await assert.rejects(
        pool.query(`UPDATE ${table} SET thumbnail_media_id=$1`, [randomUUID()]),
        { code: "23503" },
      );
      await pool.query(
        `UPDATE ${table} SET thumbnail_media_id=$1 WHERE organizer_id=$2`,
        [mediaId, testOrganizerId],
      );
    }

    await assert.rejects(
      pool.query(
        "UPDATE venues SET thumbnail_media_id=$1 WHERE organizer_id=$2",
        [mediaId, otherOrganizer],
      ),
      { code: "23503" },
    );

    await pool.query("DELETE FROM media_assets WHERE id=$1", [mediaId]);

    for (const table of ["packages", "services", "venues"]) {
      assert.equal(
        (await pool.query(`SELECT thumbnail_media_id FROM ${table}`)).rows[0]
          .thumbnail_media_id,
        null,
      );
    }

    assert.deepEqual(
      (
        await pool.query(
          "SELECT organizer_id, thumbnail_media_id FROM venues WHERE organizer_id=$1",
          [testOrganizerId],
        )
      ).rows,
      [{ organizer_id: testOrganizerId, thumbnail_media_id: null }],
    );

    assert.equal(
      (
        await pool.query(
          "SELECT relrowsecurity FROM pg_class WHERE oid='public.venues'::regclass",
        )
      ).rows[0].relrowsecurity,
      true,
    );
    const clientPrivileges = await pool.query(
      `SELECT rolname, has_table_privilege(oid, 'public.venues', 'SELECT,INSERT,UPDATE,DELETE') AS can_access
       FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`,
    );
    assert.ok(clientPrivileges.rows.every((role) => role.can_access === false));
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
