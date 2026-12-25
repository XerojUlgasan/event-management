import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";

const migration = "20261225010000_remove_catalog_canvas_and_legacy_pricing";

const removedColumns = [
  "event_days_quotations_items.hourly_rate_minor",
  "event_days_quotations_items.included_hours",
  "packages.canvas",
  "services.canvas",
  "services.fixed_price_pesos",
  "services.hourly_rate_pesos",
  "services.included_hours",
  "venues.canvas",
];

test("removing canvas and hourly columns keeps records, stored line amounts and history protection", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const database = `em_canvas_removal_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let pool: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    pool = new Pool({ ...connection, database, options: testOrganizerOptions });
    const db = pool;
    const root = new URL("../prisma/migrations/", import.meta.url);

    const apply = async (name: string) =>
      db.query(await readFile(new URL(`${name}/migration.sql`, root), "utf8"));

    for (const entry of (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name < migration)
      .sort((a, b) => a.name.localeCompare(b.name)))
      await apply(entry.name);

    await provisionTestOrganizer(db);

    const insert = async (statement: string, values: unknown[] = []) =>
      (await db.query<{ id: string }>(`${statement} RETURNING id`, values))
        .rows[0].id;

    const canvas = JSON.stringify([
      { id: randomUUID(), title: "Old canvas", widgets: [] },
    ]);
    const packageId = await insert(
      "INSERT INTO packages(name,slug,max_guests,price,canvas) VALUES ('Package','package',100,1000,$1::jsonb)",
      [canvas],
    );
    const serviceId = await insert(
      `INSERT INTO services(name,slug,description,hourly_rate_pesos,fixed_price_pesos,included_hours,canvas)
       VALUES ('Service','service','Description',500,2000,2,$1::jsonb)`,
      [canvas],
    );
    await insert(
      "INSERT INTO venues(name,slug,fixed_price_pesos,canvas) VALUES ('Venue','venue',3000,$1::jsonb)",
      [canvas],
    );

    const customer = await insert(
      "INSERT INTO users(email,password_hash) VALUES ('customer@example.test','unused')",
    );
    const actor = await insert(
      "INSERT INTO users(email,role,password_hash) VALUES ('admin@example.test','admin','unused')",
    );

    const quotation = async (status: "draft" | "sent") => {
      const booking = await insert(
        "INSERT INTO booking_requests(organizer_id,customer_id) VALUES ($1,$2)",
        [testOrganizerId, customer],
      );
      const day = await insert(
        "INSERT INTO event_days(booking_request_id,event_date) VALUES ($1,'2030-01-01')",
        [booking],
      );
      const header = await insert(
        "INSERT INTO booking_quotations(booking_request_id,version,created_by) VALUES ($1,1,$2)",
        [booking, actor],
      );
      const section = await insert(
        "INSERT INTO event_days_quotations(booking_quotation_id,event_day_id,day_snapshot,reviewed_at) VALUES ($1,$2,'{}',now())",
        [header, day],
      );
      const item = await insert(
        `INSERT INTO event_days_quotations_items(quotation_id,item_type,service_id,name,fixed_price_minor,included_hours,hourly_rate_minor,total_hours,sort_order)
         VALUES ($1,'service',$2,'Service',200000,2,50000,4,0)`,
        [section, serviceId],
      );

      if (status === "sent")
        await db.query(
          "UPDATE booking_quotations SET status='sent',sent_at=now() WHERE id=$1",
          [header],
        );

      return { header, section, item };
    };

    const draft = await quotation("draft");
    const sent = await quotation("sent");

    const tables = [
      "packages",
      "services",
      "venues",
      "booking_quotations",
      "event_days_quotations",
      "event_days_quotations_items",
    ];

    const removed = removedColumns.map((column) => column.split("."));

    const snapshot = async () => {
      const result: Record<string, unknown[]> = {};

      for (const table of tables) {
        const { rows } = await db.query<{ row: Record<string, unknown> }>(
          `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`,
        );
        result[table] = rows.map(({ row }) => {
          for (const [owner, column] of removed)
            if (owner === table) delete row[column];

          return row;
        });
      }

      return result;
    };

    const existingColumns = async () =>
      (
        await db.query<{ name: string }>(
          `SELECT table_name || '.' || column_name AS name FROM information_schema.columns
           WHERE table_schema='public' AND table_name || '.' || column_name = ANY($1) ORDER BY 1`,
          [removedColumns],
        )
      ).rows.map(({ name }) => name);

    const totals = async () =>
      (
        await db.query(
          `SELECT quotation_id, sum(fixed_price_minor)::int AS total
           FROM event_days_quotations_items GROUP BY quotation_id ORDER BY 1`,
        )
      ).rows;

    assert.deepEqual(await existingColumns(), removedColumns);
    const rowsBefore = await snapshot();
    const totalsBefore = await totals();

    await apply(migration);

    assert.deepEqual(await existingColumns(), []);
    // Every row and every remaining value survives, including stored line amounts.
    // Hourly excess is not folded into them.
    assert.deepEqual(await snapshot(), rowsBefore);
    assert.deepEqual(await totals(), totalsBefore);
    assert.deepEqual(
      totalsBefore.map(({ total }) => total),
      [200_000, 200_000],
    );

    assert.deepEqual(
      (
        await db.query(
          "SELECT contents, addons, venue_is_optional FROM packages WHERE id=$1",
          [packageId],
        )
      ).rows,
      [
        {
          contents: { inclusions: [], exclusions: [] },
          addons: [],
          venue_is_optional: false,
        },
      ],
    );
    assert.deepEqual(
      (
        await db.query(
          "SELECT pricing_mode, base_price_minor, provider_type, minimum_lead_days FROM services WHERE id=$1",
          [serviceId],
        )
      ).rows,
      [
        {
          pricing_mode: "fixed",
          base_price_minor: "0",
          provider_type: "in_house",
          minimum_lead_days: 0,
        },
      ],
    );
    assert.deepEqual(
      (await db.query("SELECT house_rules, fixed_price_pesos FROM venues"))
        .rows,
      [{ house_rules: [], fixed_price_pesos: 3000 }],
    );

    for (const [statement, id] of [
      [
        "UPDATE booking_quotations SET terms='changed' WHERE id=$1",
        sent.header,
      ],
      ["DELETE FROM booking_quotations WHERE id=$1", sent.header],
      [
        "UPDATE event_days_quotations SET revision_reason='changed' WHERE id=$1",
        sent.section,
      ],
      [
        "UPDATE event_days_quotations_items SET fixed_price_minor=1 WHERE id=$1",
        sent.item,
      ],
      ["DELETE FROM event_days_quotations_items WHERE id=$1", sent.item],
    ])
      await assert.rejects(db.query(statement, [id]), { code: "23514" });

    await assert.rejects(
      db.query(
        "UPDATE event_days_quotations_items SET item_type='fee', service_id=NULL WHERE id=$1",
        [draft.item],
      ),
      { code: "23514" },
    );

    // The recreated function sends a draft without any hourly columns.
    await db.query(
      "UPDATE booking_quotations SET status='sent',sent_at=now() WHERE id=$1",
      [draft.header],
    );
    await assert.rejects(
      db.query("UPDATE booking_quotations SET terms='changed' WHERE id=$1", [
        draft.header,
      ]),
      { code: "23514" },
    );
  } finally {
    await pool?.end();
    // pool.end() can settle before its sockets close. FORCE would kill those
    // sessions and fail the test with a late, unhandled error.
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
