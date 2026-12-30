import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const migration = "20261230100000_remove_quotation_terms";

test("removing quotation terms preserves draft and delivered history", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const name = `em_terms_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let db: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    db = new Pool({ ...connection, database: name });
    const root = new URL("../prisma/migrations/", import.meta.url);

    const entries = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries.filter((e) => e.name < migration))
      await db.query(
        await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
      );

    const organizer = randomUUID(),
      actor = randomUUID(),
      customer = randomUUID();
    const booking = randomUUID(),
      other = randomUUID(),
      day = randomUUID(),
      sent = randomUUID(),
      draft = randomUUID(),
      section = randomUUID(),
      item = randomUUID();
    await db.query(
      "INSERT INTO organizers(id,slug,name) VALUES($1,$2,'Test')",
      [organizer, `terms-${organizer}`],
    );
    await db.query(
      "INSERT INTO users(id,email,password_hash) VALUES($1,$3,'unused'),($2,$4,'unused')",
      [actor, customer, `${actor}@example.test`, `${customer}@example.test`],
    );
    await db.query(
      "INSERT INTO organizer_memberships(organizer_id,user_id,role) VALUES($1,$2,'admin')",
      [organizer, actor],
    );
    await db.query(
      "INSERT INTO booking_requests(id,organizer_id,customer_id,time_zone) VALUES($1,$3,$4,'Asia/Manila'),($2,$3,$4,'Asia/Manila')",
      [booking, other, organizer, customer],
    );
    await db.query(
      "INSERT INTO event_days(id,booking_request_id,event_date) VALUES($1,$2,'2099-01-01')",
      [day, booking],
    );
    await db.query(
      "INSERT INTO booking_quotations(id,booking_request_id,version,created_by,terms) VALUES($1,$3,1,$5,'sent text'),($2,$4,1,$5,'draft text')",
      [sent, draft, booking, other, actor],
    );
    await db.query(
      "INSERT INTO event_days_quotations(id,booking_quotation_id,event_day_id,day_snapshot,reviewed_at) VALUES($1,$2,$3,'{}',now())",
      [section, sent, day],
    );
    await db.query(
      "INSERT INTO event_days_quotations_items(id,quotation_id,item_type,name,fixed_price_minor,sort_order) VALUES($1,$2,'fee','Fee',100,0)",
      [item, section],
    );
    await db.query(
      "UPDATE event_days SET decision_at=now(),decision_by=$2,decision_snapshot=public.event_day_decision_scope(id) WHERE id=$1",
      [day, actor],
    );
    await db.query(
      "UPDATE booking_quotations SET status='sent',sent_at=now(),expiry_days=7,down_payment_minor=100 WHERE id=$1",
      [sent],
    );
    const before = (
      await db.query(
        "SELECT to_jsonb(q) - 'terms' AS value FROM booking_quotations q WHERE id=ANY($1::uuid[]) ORDER BY id",
        [[sent, draft]],
      )
    ).rows;
    await db.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );
    const columns = await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='booking_quotations' AND column_name='terms'",
    );
    assert.equal(columns.rowCount, 0);
    assert.deepEqual(
      (
        await db.query(
          "SELECT to_jsonb(q) AS value FROM booking_quotations q WHERE id=ANY($1::uuid[]) ORDER BY id",
          [[sent, draft]],
        )
      ).rows,
      before,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "SELECT count(*) AS n FROM booking_quotations WHERE id=ANY($1::uuid[])",
            [[sent, draft]],
          )
        ).rows[0].n,
      ),
      2,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "SELECT count(*) AS n FROM event_days_quotations_items WHERE id=$1 AND quotation_id=$2",
            [item, section],
          )
        ).rows[0].n,
      ),
      1,
    );
    await db.query(
      "UPDATE booking_quotations SET customer_response='accepted',responded_by=$2,responded_at=now() WHERE id=$1",
      [sent, customer],
    );
    await assert.rejects(
      db.query("UPDATE booking_quotations SET down_payment_required=true WHERE id=$1", [sent]),
      { code: "23514" },
    );
    await assert.rejects(
      db.query("UPDATE booking_quotations SET expiry_days=14 WHERE id=$1", [
        sent,
      ]),
      { code: "23514" },
    );
  } finally {
    await db?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.end();
  }
});
