import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { DB } from "../src/db/types.js";
import { createIssue261Fixtures } from "./helpers/issue-261-fixtures.js";
import { testDatabaseUrl } from "./helpers/set-test-config.js";

test("issue 261 fixtures create isolated roles, drafts, arrangements and accepted quotes", async () => {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  const admin = new Pool({ connectionString: url.href });
  const name = `em_261_fixture_${randomUUID().replaceAll("-", "")}`;
  let pool: Pool | undefined;
  let db: Kysely<DB> | undefined;

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    url.pathname = name;
    pool = new Pool({ connectionString: url.href });
    const root = new URL("../prisma/migrations/", import.meta.url);

    for (const entry of (await readdir(root, { withFileTypes: true }))
      .filter((item) => item.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await pool.query(
        await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
      );
    }

    db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
    const f = await createIssue261Fixtures(db, pool);
    assert.equal(
      new Set([
        f.customer.id,
        f.otherCustomer.id,
        f.manager.id,
        f.readOnlyMember.id,
        f.otherManager.id,
      ]).size,
      5,
    );
    assert.notEqual(f.organizer.id, f.otherBusiness.id);
    assert.equal(
      new Set(Object.values(f.services).map((service) => service.id)).size,
      3,
    );
    const draft = await f.partialDraft();
    const savedDraft = await db
      .selectFrom("booking_requests")
      .select("submitted_at")
      .where("id", "=", draft.id)
      .executeTakeFirstOrThrow();
    assert.equal(savedDraft.submitted_at, null);
    assert.equal(draft.partialChoice.customerVenue.address, "");
    const catalog = await f.booking("requested", "catalog");
    const mixed = await f.booking("requested", "private-help");
    const scheduled = await f.booking("scheduled", "catalog");
    const quote = await f.acceptedQuote(catalog);
    const scheduledQuote = await f.acceptedQuote(scheduled);
    const rows = await pool.query<{
      venue_kind: string;
      customer_venue_name: string | null;
      customer_venue_address: string | null;
      customer_venue_instructions: string | null;
    }>(
      "select venue_kind, customer_venue_name, customer_venue_address, customer_venue_instructions from event_days where booking_request_id=$1 order by event_date",
      [mixed.id],
    );
    assert.deepEqual(rows.rows, [
      {
        venue_kind: "customer_provided",
        customer_venue_name: "Fixture hotel",
        customer_venue_address: "1 Example Road",
        customer_venue_instructions: null,
      },
      {
        venue_kind: "help_requested",
        customer_venue_name: null,
        customer_venue_address: null,
        customer_venue_instructions: null,
      },
    ]);
    const selected = await pool.query<{
      venue_kind: string;
      excess_minutes: number;
    }>(
      "select d.venue_kind, v.excess_minutes from event_days d join event_days_venue v on v.event_day_id=d.id where d.booking_request_id=$1 order by d.event_date",
      [catalog.id],
    );
    assert.deepEqual(selected.rows, [
      { venue_kind: "included", excess_minutes: 0 },
      { venue_kind: "separate", excess_minutes: 120 },
    ]);
    assert.equal(catalog.lines.length, 4);
    const quotes = await pool.query<{
      status: string;
      customer_response: string;
      section_count: string;
      total: string;
    }>(
      `select q.status, q.customer_response, count(distinct s.id)::text as section_count,
       sum(i.fixed_price_minor)::text as total from booking_quotations q
       join event_days_quotations s on s.booking_quotation_id=q.id
       join event_days_quotations_items i on i.quotation_id=s.id
       where q.id = any($1::uuid[]) group by q.id order by q.id`,
      [[quote.id, scheduledQuote.id]],
    );
    assert.deepEqual(
      quotes.rows,
      Array(2).fill({
        status: "sent",
        customer_response: "accepted",
        section_count: "2",
        total: "800000",
      }),
    );
    const statuses = await db
      .selectFrom("event_days")
      .select("status")
      .where("booking_request_id", "=", scheduled.id)
      .execute();
    assert.deepEqual(
      statuses.map((day) => day.status),
      ["scheduled", "scheduled"],
    );
  } finally {
    if (db) await db.destroy();
    else await pool?.end();

    try {
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    } finally {
      await admin.end();
    }
  }
});
