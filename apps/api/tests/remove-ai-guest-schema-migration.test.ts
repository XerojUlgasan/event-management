import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const migration = "20261227130000_remove_ai_guest_schema";

test("upgrade removes AI and guest artifacts while retaining human data and access", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const database = `em_ai_removal_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let pool: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    pool = new Pool({ ...connection, database });
    const root = new URL("../prisma/migrations/", import.meta.url);

    for (const entry of (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && e.name < migration)
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await pool.query(
        await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
      );
    }

    const org = randomUUID(),
      customer = randomUUID(),
      staff = randomUUID(),
      outsider = randomUUID();
    const conversation = randomUUID(),
      guestConversation = randomUUID(),
      privateConversation = randomUUID(),
      guest = randomUUID(),
      draft = randomUUID();
    const customerMessage = randomUUID(),
      adminMessage = randomUUID(),
      assistantMessage = randomUUID(),
      anonymousMessage = randomUUID(),
      claimedGuestMessage = randomUUID();
    await pool.query(
      "INSERT INTO organizers(id,slug,name) VALUES ($1,'fixture','Fixture')",
      [org],
    );
    await pool.query(
      "INSERT INTO users(id,email,role,password_hash) VALUES ($1,'customer@fixture.test','customer','fixture'),($2,'staff@fixture.test','admin','fixture'),($3,'outsider@fixture.test','customer','fixture')",
      [customer, staff, outsider],
    );
    await pool.query(
      "INSERT INTO organizer_memberships(organizer_id,user_id,role) VALUES ($1,$2,'admin')",
      [org, staff],
    );
    await pool.query(
      "INSERT INTO guest_chat_identities(id,organizer_id,token_hash) VALUES ($1,$2,'fixture')",
      [guest, org],
    );
    await pool.query(
      "INSERT INTO booking_requests(id,organizer_id,customer_id,submitted_at) VALUES ($1,$2,$3,NULL)",
      [draft, org, customer],
    );
    await pool.query(
      "INSERT INTO conversations(id,organizer_id,customer_id,booking_request_id) VALUES ($1,$2,$3,$4)",
      [conversation, org, customer, draft],
    );
    await pool.query(
      "INSERT INTO conversations(id,organizer_id,guest_identity_id) VALUES ($1,$2,$3)",
      [guestConversation, org, guest],
    );
    await pool.query(
      'INSERT INTO conversations(id,organizer_id,customer_id,ai_handoff) VALUES ($1,$2,$3,\'{"visibility":"customer_only"}\')',
      [privateConversation, org, customer],
    );
    await pool.query(
      "INSERT INTO messages(id,conversation_id,sender_id,sender_role,body) VALUES ($1,$3,$4,'customer','customer text'),($2,$3,$5,'admin','admin text')",
      [customerMessage, adminMessage, conversation, customer, staff],
    );
    await pool.query(
      "INSERT INTO messages(id,conversation_id,sender_role,body) VALUES ($1,$2,'assistant','assistant')",
      [assistantMessage, conversation],
    );
    await pool.query(
      "INSERT INTO messages(id,conversation_id,sender_role,guest_origin,body) VALUES ($1,$2,'customer',true,'anonymous')",
      [anonymousMessage, guestConversation],
    );
    await pool.query(
      "INSERT INTO messages(id,conversation_id,sender_role,guest_origin,body) VALUES ($1,$2,'customer',true,'claimed anonymous')",
      [claimedGuestMessage, conversation],
    );
    await pool.query(
      "INSERT INTO message_images(message_id,position,storage_key,mime_type,byte_size,content_hash) VALUES ($1,0,'fixture.png','image/png',1,$2)",
      [customerMessage, "a".repeat(64)],
    );
    const handoff = randomUUID(),
      keptNotification = randomUUID();
    await pool.query(
      "INSERT INTO notifications(id,organizer_id,recipient_user_id,type,source_event_id,payload) VALUES ($1,$3,$4,'human_review_requested',gen_random_uuid(),'{}'),($2,$3,$4,'booking_status_updated',gen_random_uuid(),'{}')",
      [handoff, keptNotification, org, staff],
    );
    await pool.query(
      "INSERT INTO notification_emails(notification_id,recipient_email) VALUES ($1,'staff@fixture.test'),($2,'staff@fixture.test')",
      [handoff, keptNotification],
    );
    await pool.query(
      "INSERT INTO background_jobs(organizer_id,type,payload,dedupe_key) VALUES ($1,'process_image_message','{}','image'),($1,'embed_package','{}','embed'),($1,'embed_service','{}','service'),($1,'process_message','{}','old'),($1,'extract_supporting_document','{}','document'),($1,'embed_document_chunk','{}','chunk'),($1,'send_notification_email',jsonb_build_object('notificationId',$2::text),$2::text),($1,'send_notification_email',jsonb_build_object('notificationId',$3::text),$3::text),($1,'other_job','{}','other')",
      [org, handoff, keptNotification],
    );
    await pool.query(
      "CREATE SCHEMA clemora_realtime_access; CREATE FUNCTION clemora_realtime_access.can_receive_conversation(text) RETURNS boolean LANGUAGE sql AS 'SELECT false'",
    );
    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );
    assert.deepEqual(
      (await pool.query("SELECT body FROM messages ORDER BY body")).rows.map(
        (r) => r.body,
      ),
      ["admin text", "customer text"],
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int n FROM message_images WHERE message_id=$1",
          [customerMessage],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int n FROM booking_requests WHERE id=$1 AND submitted_at IS NULL",
          [draft],
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(
      (await pool.query("SELECT id FROM conversations")).rows.map((r) => r.id),
      [conversation],
    );
    assert.deepEqual(
      (
        await pool.query("SELECT type FROM background_jobs ORDER BY type")
      ).rows.map((r) => r.type),
      ["other_job", "send_notification_email"],
    );
    assert.deepEqual(
      (await pool.query("SELECT id FROM notifications")).rows.map((r) => r.id),
      [keptNotification],
    );
    assert.deepEqual(
      (
        await pool.query("SELECT notification_id FROM notification_emails")
      ).rows.map((r) => r.notification_id),
      [keptNotification],
    );

    const client = await pool.connect();

    try {
      for (const role of ["anon", "authenticated"] as const) {
        await client.query(`SET ROLE ${role}`);

        for (const table of ["conversations", "messages", "message_images"]) {
          await assert.rejects(client.query(`SELECT * FROM ${table}`), {
            code: "42501",
          });
        }

        await client.query("RESET ROLE");
      }
    } finally {
      await client.query("RESET ROLE");
      client.release();
    }

    for (const [user, expected] of [
      [customer, true],
      [staff, true],
      [outsider, false],
    ] as const) {
      const session = randomUUID();
      await pool.query(
        "INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+interval '1 day')",
        [session, user, randomUUID()],
      );
      const claims = JSON.stringify({
        clemora_scope: "conversation_messages",
        role: "authenticated",
        conversation_id: conversation,
        clemora_session_id: session,
        sub: user,
      });
      await pool.query("SELECT set_config('request.jwt.claims',$1,false)", [
        claims,
      ]);
      assert.equal(
        (
          await pool.query(
            "SELECT clemora_realtime_access.can_receive_conversation($1) allowed",
            [`conversation:${conversation}`],
          )
        ).rows[0].allowed,
        expected,
      );
    }
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
