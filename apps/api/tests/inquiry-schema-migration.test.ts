import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { testDatabaseUrl } from "./helpers/set-test-config.js";

const migration = "20261206140000_simplify_inquiry_metadata";

test("inquiry consolidation upgrades existing data and preserves ownership and history constraints", async () => {
  const url = new URL(testDatabaseUrl("postgres"));
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  const database = `em_inquiry_upgrade_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: url.href });
  let db: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    url.pathname = database;
    db = new Pool({ connectionString: url.href });

    const root = new URL("../prisma/migrations/", import.meta.url);
    const entries = await readdir(root, { withFileTypes: true });

    for (const name of entries
      .filter((entry) => entry.isDirectory() && entry.name < migration)
      .map((entry) => entry.name)
      .sort()) {
      await db.query(
        await readFile(new URL(`${name}/migration.sql`, root), "utf8"),
      );
    }

    const upgrade = await readFile(
      new URL(`${migration}/migration.sql`, root),
      "utf8",
    );

    const organizer = randomUUID();
    const otherOrganizer = randomUUID();
    const customer = randomUUID();
    const actor = randomUUID();
    const open = randomUUID();
    const confirmed = randomUUID();
    const conversation = randomUUID();
    const answeredMessage = randomUUID();
    const waitingMessage = randomUUID();
    const draftRevision = randomUUID();
    const historyId = randomUUID();
    const requestId = randomUUID();
    const ruleRevision = randomUUID();
    const unrelatedAudit = randomUUID();
    const packageId = randomUUID();
    const quote = randomUUID();
    const at = "2026-12-06T12:34:56.123456Z";

    await db.query(
      "INSERT INTO organizers(id,slug,name) VALUES($1,'schema-upgrade','Schema upgrade'),($2,'another-schema','Another schema')",
      [organizer, otherOrganizer],
    );
    await db.query(
      "INSERT INTO users(id,email,password_hash,role) VALUES($1,'customer@example.test','unused','customer'),($2,'organizer@example.test','unused','admin')",
      [customer, actor],
    );
    await db.query(
      `INSERT INTO booking_requests(id,organizer_id,reference,customer_id,event_type,
         preferred_date,time_zone,contact_name,phone_number,out_of_range)
       VALUES($1,$3,'UPGRADE-OPEN',$4,'Wedding','2099-01-01','Asia/Manila','Fixture','00000000000',false),
         ($2,$3,'UPGRADE-CONFIRMED',$4,'Wedding','2099-01-01','Asia/Manila','Fixture','00000000000',false)`,
      [open, confirmed, organizer, customer],
    );
    await db.query(
      `INSERT INTO conversations(id,organizer_id,customer_id,booking_request_id,
         inquiry_answered_customer_message_id,inquiry_waiting_message_id,inquiry_new_cleared)
       VALUES($1,$2,$3,$4,$5,$6,true)`,
      [
        conversation,
        organizer,
        customer,
        open,
        answeredMessage,
        waitingMessage,
      ],
    );
    await db.query(
      `INSERT INTO messages(id,conversation_id,sender_id,sender_role,body)
       VALUES($1,$3,$4,'customer','What is included?'),($2,$3,$5,'admin','How many guests?')`,
      [answeredMessage, waitingMessage, conversation, customer, actor],
    );

    const agreedScope = { venue: null, guestCount: 80 };
    const checks = [{ scope: { venue: null }, stale: false }];
    const consultation = { note: null };
    const draft = { revision: draftRevision, items: [], terms: null };
    await db.query(
      `INSERT INTO inquiry_workflows(booking_request_id,organizer_id,revision,agreed_scope,
         feasibility_checks,consultation,quotation_draft,quotation_draft_revision,follow_up_action,follow_up_time_zone)
       VALUES($1,$2,2,$3,$4,$5,$6,$7,'Call venue','Asia/Manila')`,
      [
        open,
        organizer,
        agreedScope,
        JSON.stringify(checks),
        consultation,
        draft,
        draftRevision,
      ],
    );
    await db.query(
      "INSERT INTO inquiry_workflows(booking_request_id,organizer_id,confirmed_at) VALUES($1,$2,date_trunc('milliseconds',$3::timestamptz))",
      [confirmed, organizer, at],
    );

    const request = { requestId, action: { kind: "complete_follow_up" } };
    const history = {
      requestId,
      revision: 2,
      request,
      summary: "Follow-up recorded",
      note: null,
      scope: [],
    };
    await db.query(
      `INSERT INTO inquiry_workflow_history(id,organizer_id,booking_request_id,actor_id,
         request_id,revision,request,summary,scope,created_at)
       VALUES($1,$2,$3,$4,$5,2,$6,$7,'[]',$8)`,
      [
        historyId,
        organizer,
        open,
        actor,
        requestId,
        request,
        history.summary,
        at,
      ],
    );
    await db.query(
      `INSERT INTO audit_events(id,organizer_id,actor_id,action,entity_type,entity_id,metadata)
       VALUES($1,$2,$3,'booking.addon_changed','booking_request',$4,'{"kept":true}')`,
      [unrelatedAudit, organizer, actor, open],
    );
    await db.query(
      `INSERT INTO organizer_confirmation_rules(organizer_id,revision,authority,evidence_prompt,updated_by,updated_at)
       VALUES($1,$3,'owner','Record approval',$4,$5),($2,gen_random_uuid(),null,null,$4,$5)`,
      [organizer, otherOrganizer, ruleRevision, actor, at],
    );
    await db.query(
      `INSERT INTO packages(id,organizer_id,name,slug,max_guests,price)
       VALUES($1,$2,'Upgrade package','upgrade-package',100,1000)`,
      [packageId, organizer],
    );
    await db.query(
      `INSERT INTO quotations(id,booking_request_id,offered_package_id,created_by,version,
         base_amount_minor,total_amount_minor,status,sent_at)
       VALUES($1,$2,$3,$4,1,100000,100000,'sent',$5)`,
      [quote, confirmed, packageId, actor, at],
    );

    const client = await db.connect();

    try {
      await assert.rejects(
        client.query(upgrade),
        /does not match its event brief/,
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    assert.equal(
      (
        await db.query("SELECT id FROM inquiry_workflow_history WHERE id=$1", [
          historyId,
        ])
      ).rowCount,
      1,
    );

    await db.query(
      `INSERT INTO inquiry_event_briefs(booking_request_id,organizer_id,quotation_id,confirmed_by,
         confirmed_at,rule_snapshot,evidence,tasks)
       VALUES($1,$2,$3,$4,$5,'{"authority":"owner"}','Approved','[]')`,
      [confirmed, organizer, quote, actor, at],
    );
    await db.query(upgrade);

    const state = (
      await db.query(
        `SELECT w.details, w.follow_up_action, c.inquiry_attention, o.confirmation_rule
         FROM inquiry_workflows w JOIN conversations c ON c.booking_request_id=w.booking_request_id
         JOIN organizers o ON o.id=w.organizer_id WHERE w.booking_request_id=$1`,
        [open],
      )
    ).rows[0];
    assert.deepEqual(state.details, {
      agreedScope,
      feasibilityChecks: checks,
      consultation,
      quotationDraft: draft,
    });
    assert.equal(state.follow_up_action, "Call venue");
    assert.deepEqual(state.inquiry_attention, {
      answeredCustomerMessageId: answeredMessage,
      waitingMessageId: waitingMessage,
      newCleared: true,
    });
    assert.deepEqual(state.confirmation_rule, {
      revision: ruleRevision,
      authority: "owner",
      evidencePrompt: "Record approval",
      updatedBy: actor,
      updatedAt: at,
    });
    const disabled = (
      await db.query("SELECT confirmation_rule FROM organizers WHERE id=$1", [
        otherOrganizer,
      ])
    ).rows[0].confirmation_rule;
    assert.equal(disabled.authority, null);
    assert.equal(disabled.evidencePrompt, null);
    assert.ok(disabled.revision);

    const migrated = (
      await db.query(
        `SELECT inquiry_workflow_booking_id, actor_id, metadata, created_at= $2::timestamptz AS exact_time
         FROM audit_events WHERE id=$1`,
        [historyId, at],
      )
    ).rows[0];
    assert.deepEqual(migrated, {
      inquiry_workflow_booking_id: open,
      actor_id: actor,
      metadata: history,
      exact_time: true,
    });
    assert.deepEqual(
      (
        await db.query(
          "SELECT quotation_id, confirmed_at=$2::timestamptz AS exact_time FROM inquiry_event_briefs WHERE booking_request_id=$1",
          [confirmed, at],
        )
      ).rows[0],
      { quotation_id: quote, exact_time: true },
    );
    assert.deepEqual(
      (
        await db.query(
          "SELECT to_regclass('inquiry_workflow_history') AS history, to_regclass('organizer_confirmation_rules') AS rules",
        )
      ).rows[0],
      { history: null, rules: null },
    );

    await db.query(
      await readFile(
        new URL("20261213144000_confirm_reviewed_booking/migration.sql", root),
        "utf8",
      ),
    );
    assert.deepEqual(
      (
        await db.query(
          `SELECT rule_snapshot, evidence, budget_revision FROM inquiry_event_briefs
         WHERE booking_request_id=$1`,
          [confirmed],
        )
      ).rows[0],
      {
        rule_snapshot: { authority: "owner" },
        evidence: "Approved",
        budget_revision: null,
      },
    );
    assert.deepEqual(
      (
        await db.query("SELECT confirmation_rule FROM organizers WHERE id=$1", [
          organizer,
        ])
      ).rows[0].confirmation_rule,
      state.confirmation_rule,
    );

    const currentQuote = randomUUID();
    await db.query(
      `INSERT INTO quotations(id,booking_request_id,offered_package_id,created_by,version,
         base_amount_minor,total_amount_minor,status,sent_at)
       VALUES($1,$2,$3,$4,1,100000,100000,'sent',$5)`,
      [currentQuote, open, packageId, actor, at],
    );
    const recordReviewedBooking = `INSERT INTO inquiry_event_briefs(
        booking_request_id, organizer_id, quotation_id, confirmed_by, budget_revision)
      VALUES($1,$2,$3,$4,$5) RETURNING rule_snapshot, evidence, budget_revision`;
    await assert.rejects(
      db.query(recordReviewedBooking, [
        open,
        organizer,
        currentQuote,
        actor,
        null,
      ]),
      { code: "23514" },
    );
    await assert.rejects(
      db.query(recordReviewedBooking, [
        open,
        organizer,
        currentQuote,
        actor,
        "invalid",
      ]),
      { code: "23514" },
    );
    const budgetRevision = "a".repeat(64);
    assert.deepEqual(
      (
        await db.query(recordReviewedBooking, [
          open,
          organizer,
          currentQuote,
          actor,
          budgetRevision,
        ])
      ).rows[0],
      { rule_snapshot: null, evidence: null, budget_revision: budgetRevision },
    );
    await db.query(
      "DELETE FROM inquiry_event_briefs WHERE booking_request_id=$1",
      [open],
    );
    await db.query("DELETE FROM quotations WHERE id=$1", [currentQuote]);

    const duplicate = `INSERT INTO audit_events(organizer_id,action,entity_type,entity_id,inquiry_workflow_booking_id,metadata)
       VALUES($1,'inquiry.workflow_changed','booking_request',$2,$2,$3)`;
    await assert.rejects(
      db.query(duplicate, [organizer, open, { ...history, revision: 3 }]),
      { code: "23505" },
    );
    await assert.rejects(
      db.query(duplicate, [
        organizer,
        open,
        { ...history, requestId: randomUUID() },
      ]),
      { code: "23505" },
    );
    await assert.rejects(db.query(duplicate, [otherOrganizer, open, history]), {
      code: "23503",
    });

    await db.query("DELETE FROM booking_requests WHERE id=$1", [open]);
    const remaining = (
      await db.query(
        "SELECT id, metadata FROM audit_events WHERE id IN ($1,$2)",
        [historyId, unrelatedAudit],
      )
    ).rows;
    assert.deepEqual(remaining, [
      { id: unrelatedAudit, metadata: { kept: true } },
    ]);
    await assert.rejects(
      db.query("DELETE FROM booking_requests WHERE id=$1", [confirmed]),
      { code: "23503" },
    );
  } finally {
    await db?.end();

    try {
      await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    } finally {
      await admin.end();
    }
  }
});
