import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { testOrganizerOptions } from "./helpers/test-organizer.js";

const migration = "20261122010000_booking_request_drafts";

// Stop at the migration under test. Current booking planning starts with an
// empty booking table and has no readers for these historical documents.
async function replayBeforeDrafts(pool: Pool, root: URL) {
  let resetBookingConversationId: string | undefined;
  let preservedGeneralConversationId: string | undefined;

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((item) => item.isDirectory() && item.name < migration)
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "20261030100000_designate_existing_admins") {
      await pool.query(
        "INSERT INTO users (email, role, staff_role, password_hash) VALUES ('old-admin@example.test', 'admin', NULL, 'unused'), ('old-staff@example.test', 'admin', 'Waiter', 'unused')",
      );
    }

    if (entry.name === "20261101100000_short_booking_intake") {
      const user = await pool.query(
        "INSERT INTO users (email, role, password_hash) VALUES ('legacy-booker@example.test', 'customer', 'unused') RETURNING id",
      );
      const pkg = await pool.query(
        "INSERT INTO packages DEFAULT VALUES RETURNING id",
      );
      const version = await pool.query(
        `INSERT INTO package_versions (package_id, version, state, name, event_types, description, guest_min, guest_max, venue_details, inclusions, exclusions, terms, published_at, price_amount_minor)
        VALUES ($1, 1, 'published', 'Legacy', ARRAY['Wedding'], 'Details', 30, 100, 'Venue', ARRAY[]::text[], ARRAY[]::text[], 'Terms', now(), 100) RETURNING id`,
        [pkg.rows[0].id],
      );
      await pool.query(
        `INSERT INTO booking_requests (reference, customer_id, package_id, package_version_id, package_name, event_type, starts_at, ends_at, time_zone, guest_count, contact_name, phone_number, preferred_venue_location, out_of_range)
        VALUES ('LEGACY', $1, $2, $3, 'Legacy', 'Wedding', '2027-01-01T16:30:00Z', '2027-01-01T20:30:00Z', 'Asia/Manila', 10, 'Legacy Customer', '123', 'Manila', false)`,
        [user.rows[0].id, pkg.rows[0].id, version.rows[0].id],
      );
    }

    if (entry.name === "20261102130000_package_canvas") {
      const legacy = await pool.query(
        "SELECT id, customer_id FROM booking_requests WHERE reference = 'LEGACY'",
      );
      assert.equal(legacy.rowCount, 1);
      resetBookingConversationId = (
        await pool.query(
          "INSERT INTO conversations (customer_id, booking_request_id) VALUES ($1, $2) RETURNING id",
          [legacy.rows[0].customer_id, legacy.rows[0].id],
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO messages (conversation_id, sender_id, sender_role, body) VALUES ($1, $2, 'customer', 'Old booking transcript')",
        [resetBookingConversationId, legacy.rows[0].customer_id],
      );
      preservedGeneralConversationId = (
        await pool.query(
          "INSERT INTO conversations (customer_id) VALUES ($1) RETURNING id",
          [legacy.rows[0].customer_id],
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO messages (conversation_id, sender_id, sender_role, body) VALUES ($1, $2, 'customer', 'Keep general transcript')",
        [preservedGeneralConversationId, legacy.rows[0].customer_id],
      );
    }

    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );

    if (entry.name === "20261101100000_short_booking_intake") {
      const legacy = await pool.query(
        "SELECT preferred_date, estimated_duration, starts_at, ends_at, preferred_venue_location FROM booking_requests WHERE reference = 'LEGACY'",
      );
      assert.equal(legacy.rows[0].preferred_date, "2027-01-02");
      assert.equal(legacy.rows[0].estimated_duration, "undecided");
      assert.equal(
        legacy.rows[0].starts_at.toISOString(),
        "2027-01-01T16:30:00.000Z",
      );
      assert.equal(
        legacy.rows[0].ends_at.toISOString(),
        "2027-01-01T20:30:00.000Z",
      );
      assert.equal(legacy.rows[0].preferred_venue_location, "Manila");
    }

    if (entry.name === "20261030100000_designate_existing_admins") {
      const migrated = await pool.query(
        "SELECT email, role, staff_role FROM users WHERE email IN ('old-admin@example.test', 'old-staff@example.test') ORDER BY email",
      );
      assert.deepEqual(migrated.rows, [
        {
          email: "old-admin@example.test",
          role: "admin",
          staff_role: "System Administrator",
        },
        {
          email: "old-staff@example.test",
          role: "staff",
          staff_role: "Waiter",
        },
      ]);
    }

    if (entry.name === "20261102130000_package_canvas") {
      assert.equal(
        (
          await pool.query(
            "SELECT id FROM booking_requests WHERE reference = 'LEGACY'",
          )
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query("SELECT id FROM conversations WHERE id = $1", [
            resetBookingConversationId,
          ])
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query(
            "SELECT id FROM messages WHERE conversation_id = $1",
            [resetBookingConversationId],
          )
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query("SELECT id FROM conversations WHERE id = $1", [
            preservedGeneralConversationId,
          ])
        ).rowCount,
        1,
      );
      assert.deepEqual(
        (
          await pool.query(
            "SELECT body FROM messages WHERE conversation_id = $1",
            [preservedGeneralConversationId],
          )
        ).rows,
        [{ body: "Keep general transcript" }],
      );
    }
  }

  const finalRoles = await pool.query(
    "SELECT email, role FROM users WHERE email IN ('old-admin@example.test', 'old-staff@example.test') ORDER BY email",
  );
  assert.deepEqual(finalRoles.rows, [
    { email: "old-admin@example.test", role: "admin" },
    { email: "old-staff@example.test", role: "customer" },
  ]);
  assert.equal(
    (
      await pool.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'staff_role'",
      )
    ).rowCount,
    0,
  );
}

test("historical migrations preserve general transcripts, submitted requests, active drafts and reviews", async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const name = `em_draft_migration_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let pool: Pool | undefined;

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    pool = new Pool({
      ...connection,
      database: name,
      options: testOrganizerOptions,
    });
    const root = new URL("../prisma/migrations/", import.meta.url);

    await replayBeforeDrafts(pool, root);

    const customer = (
      await pool.query(
        "INSERT INTO users(email,password_hash,role) VALUES('migration@example.test','unused','customer') RETURNING id",
      )
    ).rows[0].id;
    const guest = (
      await pool.query(
        "INSERT INTO guest_chat_identities(token_hash) VALUES($1) RETURNING id",
        ["a".repeat(64)],
      )
    ).rows[0].id;
    const submitted = (
      await pool.query(
        `INSERT INTO booking_requests(reference,customer_id,event_type,preferred_date,time_zone,contact_name,phone_number,out_of_range,special_requests,intake_details) VALUES('OLD-001',$1,'Wedding','2099-01-01','Asia/Manila','Customer','123',false,'Quiet room',$2) RETURNING id, created_at`,
        [
          customer,
          {
            requestedServices: [
              {
                serviceId: null,
                name: "Host",
                hours: 2,
                notes: "Bilingual",
                included: false,
                updatedAt: null,
              },
            ],
            budget: "PHP 50000",
            preferences: "Blue decor",
          },
        ],
      )
    ).rows[0];
    const guestChat = (
      await pool.query(
        "INSERT INTO conversations(guest_identity_id) VALUES($1) RETURNING id",
        [guest],
      )
    ).rows[0].id;
    const customerChat = (
      await pool.query(
        "INSERT INTO conversations(customer_id) VALUES($1) RETURNING id",
        [customer],
      )
    ).rows[0].id;
    const discardedChat = (
      await pool.query(
        "INSERT INTO conversations(customer_id) VALUES($1) RETURNING id",
        [customer],
      )
    ).rows[0].id;
    const submittedChat = (
      await pool.query(
        "INSERT INTO conversations(customer_id,booking_request_id) VALUES($1,$2) RETURNING id",
        [customer, submitted.id],
      )
    ).rows[0].id;
    const fields = {
      eventType: "Anniversary",
      durationMode: "multi_day",
      requestedDates: ["2099-07-13", "2099-07-11"],
      timeZone: "Asia/Manila",
      guestCount: 75,
      contactName: "Customer",
      phoneNumber: "09123456789",
      preferredVenueLocation: "Venue",
      specialRequests: "Quiet room",
      preferences: "Blue decor",
      budget: "PHP 50000",
      requestedServices: [
        { customName: "Acoustic duo", hours: 2, notes: "Evening" },
      ],
    };
    const longNotes = `${"A".repeat(4000)}\n${"B".repeat(4000)}`;
    const longFields = {
      ...fields,
      specialRequests: "A".repeat(4000),
      preferences: "B".repeat(4000),
    };
    const review = {
      revision: 3,
      fields,
      selectedPackage: null,
      requestedServices: [
        {
          serviceId: null,
          name: "Acoustic duo",
          hours: 2,
          notes: "Evening",
          included: false,
          updatedAt: null,
        },
      ],
      warnings: ["Dates are not reserved"],
      intakeDetails: {
        requestedServices: [],
        budget: "PHP 50000",
        preferences: "Blue decor",
      },
    };
    const message = (
      await pool.query(
        "INSERT INTO messages(conversation_id,sender_role,body,booking_review) VALUES($1,'assistant','Please confirm',$2) RETURNING id",
        [customerChat, review],
      )
    ).rows[0].id;
    await pool.query(
      "INSERT INTO conversation_booking_drafts(conversation_id,status,payload,review_message_id) VALUES($1,'collecting',$7,NULL),($3,'awaiting_confirmation',$2,$4),($5,'discarded',$2,NULL),($6,'submitted',$2,NULL)",
      [
        guestChat,
        fields,
        customerChat,
        message,
        discardedChat,
        submittedChat,
        longFields,
      ],
    );

    await pool.query(
      await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
    );
    const old = (
      await pool.query("SELECT * FROM booking_requests WHERE id=$1", [
        submitted.id,
      ])
    ).rows[0];
    assert.equal(
      old.submitted_at.toISOString(),
      submitted.created_at.toISOString(),
    );
    assert.equal(old.budget, "PHP 50000");
    assert.equal(old.special_requests, "Quiet room\nBlue decor");
    assert.deepEqual(old.requested_services, [
      {
        serviceId: null,
        name: "Host",
        hours: 2,
        notes: "Bilingual",
        included: false,
        updatedAt: null,
      },
    ]);
    const chats = (
      await pool.query(
        "SELECT id,customer_id,guest_identity_id,booking_request_id FROM conversations WHERE id=ANY($1::uuid[])",
        [[guestChat, customerChat, discardedChat, submittedChat]],
      )
    ).rows;

    const byId = new Map(chats.map((row) => [row.id, row]));

    assert.equal(byId.get(guestChat).guest_identity_id, guest);
    assert.equal(byId.get(guestChat).customer_id, null);
    assert.equal(byId.get(discardedChat).booking_request_id, null);
    assert.equal(byId.get(submittedChat).booking_request_id, submitted.id);
    const drafts = (
      await pool.query(
        "SELECT * FROM booking_requests WHERE id=ANY($1::uuid[]) ORDER BY customer_id NULLS FIRST",
        [
          [
            byId.get(guestChat).booking_request_id,
            byId.get(customerChat).booking_request_id,
          ],
        ],
      )
    ).rows;
    assert.equal(drafts.length, 2);

    for (const draft of drafts) {
      assert.equal(draft.submitted_at, null);
      assert.deepEqual(
        draft.requested_days.map((d: { date: string }) => d.date),
        ["2099-07-11", "2099-07-13"],
      );
      assert.equal(
        draft.special_requests,
        draft.customer_id === null ? longNotes : "Quiet room\nBlue decor",
      );
      assert.equal(draft.budget, "PHP 50000");
      assert.deepEqual(draft.requested_services, fields.requestedServices);
    }

    const migratedMessage = (
      await pool.query("SELECT body FROM messages WHERE id=$1", [message])
    ).rows[0].body;

    for (const text of [
      "Anniversary",
      "2099-07-11",
      "Customer",
      "Acoustic duo",
      "Blue decor",
      "Dates are not reserved",
      "Please confirm",
    ])
      assert.ok(migratedMessage.includes(text), text);

    assert.equal(
      (await pool.query("SELECT count(*)::int AS n FROM booking_requests"))
        .rows[0].n,
      3,
    );
    await assert.rejects(
      pool.query(
        "INSERT INTO booking_requests(reference,submitted_at,out_of_range) VALUES('BAD',now(),false)",
      ),
      { code: "23514" },
    );
    await assert.rejects(
      pool.query(
        "UPDATE booking_requests SET duration_mode='invalid' WHERE id=$1",
        [old.id],
      ),
      { code: "23514" },
    );
    await assert.rejects(
      pool.query(
        "UPDATE booking_requests SET requested_services='{}'::jsonb WHERE id=$1",
        [old.id],
      ),
      { code: "23514" },
    );
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
