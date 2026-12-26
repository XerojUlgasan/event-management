import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { TestContext } from "node:test";
import { Pool } from "pg";
import { testDatabaseUrl } from "../helpers/set-test-config.js";

// Each entry is column:type; ? denotes nullable. Types are PostgreSQL udt_name.
const schema: Record<string, string> = {
  booking_requests:
    "id:uuid organizer_id:uuid customer_id:uuid? submission_key:uuid? contact_name:text? phone_number:text? event_type:text? time_zone:text? budget:text? notes:text? status:booking_status submitted_at:timestamptz? created_at:timestamptz updated_at:timestamptz",
  event_days:
    "id:uuid booking_request_id:uuid event_date:date starts_at:timestamptz? ends_at:timestamptz? guest_count:int4? setup:text? notes:text? status:event_day_status replacement_event_day_id:uuid? staff_link_token:text? created_at:timestamptz updated_at:timestamptz",
  event_days_venue:
    "event_day_id:uuid venue_id:uuid added_by:selection_added_by notes:text? created_at:timestamptz updated_at:timestamptz",
  event_days_package:
    "event_day_id:uuid package_id:uuid added_by:selection_added_by notes:text? created_at:timestamptz updated_at:timestamptz",
  event_days_services:
    "id:uuid event_day_id:uuid service_id:uuid requested_hours:numeric? added_by:selection_added_by notes:text? created_at:timestamptz updated_at:timestamptz",
  event_days_quotations:
    "id:uuid event_day_id:uuid version:int4 status:quotation_status currency:currency_code terms:text? previous_quotation_id:uuid? revision_reason:text? created_by:uuid sent_at:timestamptz? superseded_at:timestamptz? created_at:timestamptz updated_at:timestamptz",
  event_days_quotations_items:
    "id:uuid quotation_id:uuid item_type:quotation_item_type package_id:uuid? venue_id:uuid? service_id:uuid? name:text description:text? fixed_price_minor:int8 included_hours:numeric? hourly_rate_minor:int8? total_hours:numeric? sort_order:int4 created_at:timestamptz updated_at:timestamptz",
  event_days_quotation_reviews:
    "id:uuid quotation_id:uuid change_type:quotation_change_type previous_snapshot:jsonb current_snapshot:jsonb status:quotation_review_status changed_by:uuid reviewed_by:uuid? reviewed_at:timestamptz? created_at:timestamptz",
};

const enums: Record<string, string[]> = {
  booking_status: [
    "under_review",
    "needs_details",
    "accepted",
    "declined",
    "cancelled",
  ],
  event_day_status: [
    "requested",
    "scheduled",
    "postponed",
    "moved",
    "cancelled",
  ],
  selection_added_by: ["customer", "organizer"],
  quotation_status: ["draft", "sent", "superseded"],
  currency_code: ["PHP"],
  quotation_item_type: ["package", "venue", "service", "fee", "discount"],
  quotation_change_type: [
    "venue",
    "package",
    "service",
    "schedule",
    "guest_count",
    "setup",
  ],
  quotation_review_status: ["pending", "no_revision_needed", "revised"],
  user_role: ["admin", "customer", "super_admin"],
  organizer_membership_role: ["owner", "admin", "customer"],
  message_sender_role: ["customer", "admin", "assistant"],
  notification_type: [
    "booking_request_created",
    "booking_status_updated",
    "quotation_sent",
    "human_review_requested",
  ],
  package_type: ["catalog", "custom"],
  catalog_event_type: ["Birthday", "Wedding", "Debut", "Corporate"],
  media_kind: ["image", "video"],
  media_source: ["upload", "sample"],
  document_extraction_status: ["pending", "complete", "needs_review", "failed"],
  inquiry_feasibility_type: ["date_and_crew", "venue_and_setup", "services"],
  inquiry_feasibility_status: ["unchecked", "works", "issue"],
  inquiry_consultation_type: ["call", "visit"],
  inquiry_consultation_status: ["scheduled", "cancelled", "completed"],
  ai_tool_call_status: ["started", "succeeded", "failed"],
  background_job_status: ["pending", "running", "completed", "failed"],
  subscription_payment_status: ["pending", "paid", "expired", "canceled"],
  ai_agent_personality: ["professional", "friendly", "warm_concise"],
  event_timeline_status: ["pending", "completed"],
};

export async function testCurrentEventDays(t: TestContext) {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  const admin = new Pool({ connectionString: url.href });
  const database = `em_current_days_${randomUUID().replaceAll("-", "")}`;
  url.pathname = database;
  const db = new Pool({ connectionString: url.href });

  try {
    await admin.query(`CREATE DATABASE "${database}"`);

    const roles = (
      await db.query<{ rolname: string }>(
        "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')",
      )
    ).rows.map((r) => r.rolname);

    // Simulate Supabase default grants before every migration creates tables.
    const grantees = ["PUBLIC", ...roles.map((r) => `"${r}"`)].join(",");

    await db.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${grantees}`,
    );
    await db.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${grantees}`,
    );
    const root = new URL("../../prisma/migrations/", import.meta.url);

    const migrations = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();

    // Keep the independent-event-days assertions against their own migration state.
    for (const name of migrations) {
      if (name >= "20261221023000_booking_quotations") break;

      const migration = await readFile(
        new URL(`${name}/migration.sql`, root),
        "utf8",
      );

      if (name === "20261217130000_independent_event_days") {
        await t.test(
          "the cutover keeps a populated booking database intact",
          async () => {
            const client = await db.connect();
            const organizerId = randomUUID();

            try {
              await client.query(
                "INSERT INTO organizers(id,slug,name) VALUES($1,'cutover','Cutover')",
                [organizerId],
              );
              await client.query(
                "INSERT INTO booking_requests(organizer_id,reference,submitted_at) VALUES($1,'cutover-guard',NULL)",
                [organizerId],
              );
              await assert.rejects(client.query(migration), {
                message:
                  "Independent event days require a clean booking database",
              });
              await client.query("ROLLBACK");
              assert.deepEqual(
                (
                  await client.query(
                    "SELECT reference FROM booking_requests WHERE organizer_id=$1",
                    [organizerId],
                  )
                ).rows,
                [{ reference: "cutover-guard" }],
              );
              await client.query(
                "DELETE FROM booking_requests WHERE organizer_id=$1",
                [organizerId],
              );
              await client.query("DELETE FROM organizers WHERE id=$1", [
                organizerId,
              ]);
            } finally {
              client.release();
            }
          },
        );
      }

      await db.query(migration);
    }

    await t.test(
      "exact columns, primary keys and native enum values",
      async () => {
        for (const [table, definition] of Object.entries(schema)) {
          const expected = definition
            .split(" ")
            .map((entry) => {
              const [name, raw] = entry.split(":");

              return {
                name,
                type: raw.replace(/\?$/, ""),
                nullable: raw.endsWith("?"),
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name));

          const actual = (
            await db.query(
              `SELECT column_name AS name, udt_name AS type, is_nullable='YES' AS nullable FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY column_name`,
              [table],
            )
          ).rows.sort((a, b) => a.name.localeCompare(b.name));

          assert.deepEqual(actual, expected, table);

          const keys = (
            await db.query(
              `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=$1::regclass AND i.indisprimary ORDER BY a.attname`,
              [`public.${table}`],
            )
          ).rows.map((r) => r.attname);

          assert.deepEqual(
            keys,
            [
              table === "event_days_venue" || table === "event_days_package"
                ? "event_day_id"
                : "id",
            ],
            table,
          );
        }

        for (const [name, values] of Object.entries(enums)) {
          const actual = (
            await db.query(
              `SELECT e.enumlabel FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='public' AND t.typname=$1 ORDER BY e.enumsortorder`,
              [name],
            )
          ).rows.map((r) => r.enumlabel);

          assert.deepEqual(actual, values, name);
        }

        const metadata = (
          await db.query(
            `SELECT table_name, column_name, udt_name FROM information_schema.columns WHERE table_schema='public'
          AND (table_name,column_name) IN (('booking_request_status_history','status'),('organizer_subscription_payments','currency'))`,
          )
        ).rows;
        assert.deepEqual(
          Object.fromEntries(
            metadata.map(({ table_name, udt_name }) => [table_name, udt_name]),
          ),
          {
            booking_request_status_history: "booking_status",
            organizer_subscription_payments: "currency_code",
          },
        );

        const indexes = (
          await db.query(
            `SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public'
          AND indexname IN ('event_days_booking_date_created_id_idx','event_days_quotations_one_sent_per_day',
            'event_days_quotations_items_quote_sort_idx','event_days_quotation_reviews_pending_idx')`,
          )
        ).rows;

        const indexByName = Object.fromEntries(
          indexes.map(({ indexname, indexdef }) => [indexname, indexdef]),
        );

        assert.match(
          indexByName.event_days_booking_date_created_id_idx,
          /\(booking_request_id, event_date, created_at, id\)/,
        );
        assert.match(
          indexByName.event_days_quotations_one_sent_per_day,
          /CREATE UNIQUE INDEX .* \(event_day_id\) WHERE .*'sent'/,
        );
        assert.match(
          indexByName.event_days_quotations_items_quote_sort_idx,
          /\(quotation_id, sort_order, id\)/,
        );
        assert.match(
          indexByName.event_days_quotation_reviews_pending_idx,
          /\(quotation_id\) WHERE .*'pending'/,
        );
      },
    );

    await t.test(
      "RLS and client grants protect every target table",
      async () => {
        for (const table of Object.keys(schema)) {
          const protection = (
            await db.query(
              `SELECT relrowsecurity, EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee=0) AS public_grant FROM pg_class WHERE oid=$1::regclass`,
              [`public.${table}`],
            )
          ).rows[0];
          assert.deepEqual(
            protection,
            { relrowsecurity: true, public_grant: false },
            table,
          );

          for (const role of roles) {
            const grant = (
              await db.query(
                `SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS granted`,
                [role, `public.${table}`],
              )
            ).rows[0];
            assert.equal(grant.granted, false, `${role}: ${table}`);
            const client = await db.connect();

            try {
              await client.query(`SET ROLE "${role}"`);
              await assert.rejects(
                client.query(`SELECT * FROM public."${table}"`),
                { code: "42501" },
              );
            } finally {
              await client.query("RESET ROLE");
              client.release();
            }
          }
        }

        for (const role of ["anon", "authenticated"])
          if (!roles.includes(role))
            t.diagnostic(`${role} absent: direct client denial unverified`);

        for (const role of roles) {
          const { rows } = await db.query(
            `SELECT has_function_privilege($1, 'public.check_day_catalog_scope(uuid,uuid,uuid,uuid)', 'EXECUTE') AS catalog,
                  has_function_privilege($1, 'public.is_active_organizer_manager(uuid,uuid)', 'EXECUTE') AS membership`,
            [role],
          );
          assert.deepEqual(rows, [{ catalog: false, membership: false }]);
        }
      },
    );

    const organizer = randomUUID(),
      other = randomUUID(),
      actor = randomUUID(),
      foreignActor = randomUUID();
    const booking = randomUUID(),
      otherBooking = randomUUID(),
      sameTenantBooking = randomUUID();
    const day = randomUUID(),
      second = randomUUID(),
      foreignDay = randomUUID(),
      sameTenantDay = randomUUID();
    const venue = randomUUID(),
      foreignVenue = randomUUID(),
      service = randomUUID(),
      foreignService = randomUUID(),
      privatePackage = randomUUID();
    await db.query(
      "INSERT INTO organizers(id,slug,name) VALUES($1,'current-host','Host'),($2,'current-other','Other')",
      [organizer, other],
    );
    await db.query(
      "INSERT INTO users(id,email,password_hash) VALUES($1,'current-schema@example.test','unused'),($2,'foreign-schema@example.test','unused')",
      [actor, foreignActor],
    );
    await db.query(
      "INSERT INTO organizer_memberships(organizer_id,user_id,role) VALUES($1,$2,'admin'),($3,$4,'admin')",
      [organizer, actor, other, foreignActor],
    );
    await db.query(
      "INSERT INTO booking_requests(id,organizer_id,time_zone) VALUES($1,$4,'Asia/Manila'),($2,$5,'Asia/Manila'),($3,$4,'Asia/Manila')",
      [booking, otherBooking, sameTenantBooking, organizer, other],
    );
    await db.query(
      "INSERT INTO event_days(id,booking_request_id,event_date) VALUES($1,$5,'2099-01-01'),($2,$5,'2099-01-02'),($3,$6,'2099-01-03'),($4,$7,'2099-01-04')",
      [
        day,
        second,
        foreignDay,
        sameTenantDay,
        booking,
        otherBooking,
        sameTenantBooking,
      ],
    );
    await db.query(
      "INSERT INTO venues(id,organizer_id,name,slug) VALUES($1,$2,'Hall','hall'),($3,$4,'Other hall','other-hall')",
      [venue, organizer, foreignVenue, other],
    );
    await db.query(
      "INSERT INTO services(id,organizer_id,name,slug,description) VALUES($1,$2,'Photo','photo',''),($3,$4,'Other photo','other-photo','')",
      [service, organizer, foreignService, other],
    );
    await db.query(
      "INSERT INTO packages(id,organizer_id,name,slug,max_guests,price,package_type,custom_for_booking_request_id,published_at) VALUES($1,$2,'Private','private',100,1000,'custom',$3,NULL)",
      [privatePackage, organizer, booking],
    );

    const reject = async (sql: string, args: unknown[]) =>
      assert.rejects(db.query(sql, args), (error: unknown) => {
        const code = (error as { code?: string }).code;
        assert.ok(
          code && ["23503", "23505", "23514", "P0001"].includes(code),
          `expected integrity rejection, got ${code}`,
        );

        return true;
      });

    await t.test(
      "selection ownership, uniqueness and private package scope",
      async () => {
        const addVenue =
          "INSERT INTO event_days_venue(event_day_id,venue_id,added_by) VALUES($1,$2,'customer')";
        const addService =
          "INSERT INTO event_days_services(event_day_id,service_id,added_by) VALUES($1,$2,'organizer')";
        const addPackage =
          "INSERT INTO event_days_package(event_day_id,package_id,added_by) VALUES($1,$2,'organizer')";
        await db.query(addVenue, [day, venue]);
        await reject(addVenue, [day, venue]);
        await reject(addVenue, [second, foreignVenue]);
        await db.query(addService, [day, service]);
        await db.query(addService, [second, service]);
        await reject(addService, [day, service]);
        await reject(addService, [second, foreignService]);
        await db.query(addPackage, [day, privatePackage]);
        await db.query(addPackage, [second, privatePackage]);
        await reject(addPackage, [sameTenantDay, privatePackage]);
        await reject(addPackage, [foreignDay, privatePackage]);
      },
    );

    await t.test(
      "a non-owner server can write only a valid catalog link",
      async () => {
        const client = await db.connect();
        const serverRole = `em_day_server_${randomUUID().replaceAll("-", "")}`;
        const link =
          "INSERT INTO event_days_venue(event_day_id,venue_id,added_by) VALUES($1,$2,'organizer')";

        try {
          await client.query("BEGIN");
          await client.query(`CREATE ROLE "${serverRole}" NOLOGIN BYPASSRLS`);
          await client.query(
            `GRANT SELECT, INSERT ON event_days_venue TO "${serverRole}"`,
          );
          await client.query(`SET LOCAL ROLE "${serverRole}"`);
          await client.query(link, [sameTenantDay, venue]);
          assert.deepEqual(
            (
              await client.query(
                "SELECT venue_id FROM event_days_venue WHERE event_day_id=$1",
                [sameTenantDay],
              )
            ).rows,
            [{ venue_id: venue }],
          );
          await assert.rejects(client.query(link, [second, foreignVenue]), {
            code: "23514",
          });
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }

        assert.deepEqual(
          (
            await db.query(
              "SELECT venue_id FROM event_days_venue WHERE event_day_id=$1",
              [sameTenantDay],
            )
          ).rows,
          [],
        );
      },
    );

    await t.test(
      "schedule ranges and replacement stay within booking",
      async () => {
        await reject("UPDATE event_days SET guest_count=0 WHERE id=$1", [day]);
        await reject(
          "UPDATE event_days SET event_date='infinity' WHERE id=$1",
          [day],
        );
        await reject("UPDATE event_days SET status='scheduled' WHERE id=$1", [
          day,
        ]);
        await reject(
          "UPDATE event_days SET starts_at='2099-01-01 14:00+08', ends_at='2099-01-01 13:00+08' WHERE id=$1",
          [day],
        );
        await reject(
          "UPDATE event_days SET starts_at='2099-01-02 14:00+08', ends_at='2099-01-02 15:00+08',status='scheduled' WHERE id=$1",
          [day],
        );
        await db.query(
          "UPDATE booking_requests SET time_zone=NULL WHERE id=$1",
          [booking],
        );
        await reject(
          "UPDATE event_days SET starts_at='2099-01-01 23:00+08',ends_at='2099-01-02 01:00+08',status='scheduled' WHERE id=$1",
          [day],
        );
        await db.query(
          "UPDATE booking_requests SET time_zone='Asia/Manila' WHERE id=$1",
          [booking],
        );
        await db.query(
          "UPDATE event_days SET starts_at='2099-01-01 23:00+08',ends_at='2099-01-02 01:00+08',status='scheduled' WHERE id=$1",
          [day],
        );
        assert.equal(
          (
            await db.query(
              "SELECT ends_at-starts_at=interval '2 hours' AS overnight FROM event_days WHERE id=$1",
              [day],
            )
          ).rows[0].overnight,
          true,
        );
        await db.query("UPDATE event_days SET status='postponed' WHERE id=$1", [
          day,
        ]);
        await reject(
          "UPDATE event_days SET status='moved',replacement_event_day_id=$2 WHERE id=$1",
          [day, day],
        );
        await reject(
          "UPDATE event_days SET status='moved',replacement_event_day_id=$2 WHERE id=$1",
          [day, foreignDay],
        );
        await reject(
          "UPDATE event_days SET status='moved',replacement_event_day_id=$2 WHERE id=$1",
          [day, sameTenantDay],
        );
        await db.query("UPDATE event_days SET status='scheduled' WHERE id=$1", [
          day,
        ]);
        await reject(
          "UPDATE booking_requests SET time_zone='Pacific/Kiritimati' WHERE id=$1",
          [booking],
        );
      },
    );

    await t.test("quote items, revisions and historical records", async () => {
      const q1 = randomUUID(),
        q2 = randomUUID(),
        revision = randomUUID(),
        item = randomUUID(),
        review = randomUUID();
      const quote =
        "INSERT INTO event_days_quotations(id,event_day_id,version,created_by) VALUES($1,$2,$3,$4)";
      const line =
        "INSERT INTO event_days_quotations_items(id,quotation_id,item_type,package_id,venue_id,service_id,name,fixed_price_minor,sort_order) VALUES($1,$2,$3,$4,$5,$6,'Line',100,0)";
      await db.query(quote, [q1, day, 1, actor]);
      await db.query(quote, [q2, second, 1, actor]);
      await reject(quote, [randomUUID(), day, 1, actor]);
      await db.query(line, [item, q1, "venue", null, venue, null]);
      const fridayPackage = randomUUID(),
        saturdayPackage = randomUUID();
      await db.query(line, [
        fridayPackage,
        q1,
        "package",
        privatePackage,
        null,
        null,
      ]);
      await db.query(line, [
        saturdayPackage,
        q2,
        "package",
        privatePackage,
        null,
        null,
      ]);
      await db.query(
        "UPDATE event_days_quotations_items SET fixed_price_minor=200 WHERE id=$1",
        [saturdayPackage],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT fixed_price_minor FROM event_days_quotations_items WHERE package_id=$1 ORDER BY fixed_price_minor",
            [privatePackage],
          )
        ).rows,
        [{ fixed_price_minor: "100" }, { fixed_price_minor: "200" }],
      );
      assert.deepEqual(
        (
          await db.query("SELECT price FROM packages WHERE id=$1", [
            privatePackage,
          ])
        ).rows,
        [{ price: 1000 }],
      );
      await reject(line, [randomUUID(), q1, "venue", null, null, null]);
      await reject(line, [randomUUID(), q1, "fee", privatePackage, null, null]);
      await reject(line, [randomUUID(), q1, "service", null, venue, null]);
      await reject(line, [randomUUID(), q1, "venue", null, foreignVenue, null]);
      await reject(line, [
        randomUUID(),
        q1,
        "service",
        null,
        null,
        foreignService,
      ]);
      await reject(line, [randomUUID(), q2, "package", null, null, null]);
      await db.query(
        "UPDATE event_days_quotations SET status='sent',sent_at=now() WHERE id=$1",
        [q1],
      );
      await db.query(
        "UPDATE event_days_quotations SET status='sent',sent_at=now() WHERE id=$1",
        [q2],
      );
      await reject(
        "UPDATE event_days_quotations SET terms='changed' WHERE id=$1",
        [q1],
      );
      await reject(
        "UPDATE event_days_quotations_items SET name='changed' WHERE id=$1",
        [item],
      );
      await reject("DELETE FROM event_days_quotations_items WHERE id=$1", [
        item,
      ]);
      await reject(line, [randomUUID(), q1, "fee", null, null, null]);
      await reject(
        "INSERT INTO event_days_quotations(id,event_day_id,version,created_by,previous_quotation_id) VALUES($1,$2,2,$3,$4)",
        [revision, day, actor, q2],
      );
      await db.query(
        "INSERT INTO event_days_quotations(id,event_day_id,version,created_by,previous_quotation_id) VALUES($1,$2,2,$3,$4)",
        [revision, day, actor, q1],
      );
      await db.query(line, [randomUUID(), revision, "fee", null, null, null]);
      await reject(
        "UPDATE event_days_quotations SET status='sent',sent_at=now() WHERE id=$1",
        [revision],
      );
      await db.query(
        "INSERT INTO event_days_quotation_reviews(id,quotation_id,change_type,previous_snapshot,current_snapshot,changed_by) VALUES($1,$2,'venue',$3,$4,$5)",
        [review, q1, { name: "old" }, { name: "new" }, actor],
      );
      await reject(
        "UPDATE event_days_quotation_reviews SET previous_snapshot='{}' WHERE id=$1",
        [review],
      );
      await reject(
        "UPDATE event_days_quotation_reviews SET status='revised' WHERE id=$1",
        [review],
      );
      await reject(
        "UPDATE event_days_quotation_reviews SET status='no_revision_needed',reviewed_by=$2,reviewed_at=now() WHERE id=$1",
        [review, foreignActor],
      );
      const confirm =
        "INSERT INTO inquiry_event_briefs(booking_request_id,organizer_id,event_day_id,quotation_id,confirmed_by) VALUES($1,$2,$3,$4,$5)";
      await reject(confirm, [booking, organizer, day, q1, actor]);
      await db.query(
        "UPDATE event_days_quotation_reviews SET status='no_revision_needed',reviewed_by=$2,reviewed_at=now() WHERE id=$1",
        [review, actor],
      );
      await reject(
        "UPDATE event_days_quotation_reviews SET current_snapshot='{}' WHERE id=$1",
        [review],
      );
      await reject("DELETE FROM event_days_quotation_reviews WHERE id=$1", [
        review,
      ]);
      await db.query(
        "UPDATE event_days_quotations SET status='superseded',superseded_at=now() WHERE id=$1",
        [q1],
      );
      await db.query(
        "UPDATE event_days_quotations SET status='sent',sent_at=now() WHERE id=$1",
        [revision],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT id FROM event_days_quotations WHERE event_day_id=$1 AND status='sent'",
            [second],
          )
        ).rows,
        [{ id: q2 }],
      );
      await reject(confirm, [booking, organizer, day, q1, actor]);
      await reject(confirm, [booking, organizer, day, q2, actor]);
      await reject(confirm, [booking, other, day, revision, actor]);
      await reject(confirm, [booking, organizer, day, revision, foreignActor]);
      await db.query(confirm, [booking, organizer, day, revision, actor]);
      assert.deepEqual(
        (await db.query("SELECT status FROM event_days WHERE id=$1", [second]))
          .rows,
        [{ status: "requested" }],
      );
      await reject(confirm, [booking, organizer, second, q2, actor]);
      await db.query(
        "UPDATE event_days SET starts_at='2099-01-02 14:00+08',ends_at='2099-01-02 15:00+08',status='scheduled' WHERE id=$1",
        [second],
      );
      await db.query(confirm, [booking, organizer, second, q2, actor]);
      await reject(confirm, [booking, organizer, day, revision, actor]);
      const briefs = (
        await db.query(
          "SELECT event_day_id, quotation_id FROM inquiry_event_briefs WHERE booking_request_id=$1",
          [booking],
        )
      ).rows;
      assert.equal(briefs.length, 2);
      assert.deepEqual(
        Object.fromEntries(
          briefs.map(({ event_day_id, quotation_id }) => [
            event_day_id,
            quotation_id,
          ]),
        ),
        { [day]: revision, [second]: q2 },
      );
      await reject(
        "UPDATE event_days SET starts_at=starts_at + interval '15 minutes' WHERE id=$1",
        [day],
      );
      await db.query(
        "UPDATE event_days SET status='moved',replacement_event_day_id=$2 WHERE id=$1",
        [day, second],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT status,replacement_event_day_id FROM event_days WHERE id=$1",
            [day],
          )
        ).rows,
        [{ status: "moved", replacement_event_day_id: second }],
      );

      const conversation = randomUUID(),
        foreignConversation = randomUUID();
      await db.query(
        `INSERT INTO conversations(id,organizer_id,booking_request_id,customer_id)
         VALUES ($1,$2,$3,$4),($5,$6,$7,$8)`,
        [
          conversation,
          organizer,
          booking,
          actor,
          foreignConversation,
          other,
          otherBooking,
          foreignActor,
        ],
      );
      const delivery = `INSERT INTO messages(conversation_id,sender_id,sender_role,body,quotation_id)
        VALUES ($1,$2,'admin','Quotation',$3) RETURNING id`;
      await reject(delivery, [foreignConversation, foreignActor, revision]);
      await reject(delivery, [conversation, actor, q1]);
      const message = (
        await db.query(delivery, [conversation, actor, revision])
      ).rows[0].id;
      await reject(delivery, [conversation, actor, revision]);
      await reject("UPDATE messages SET quotation_id=NULL WHERE id=$1", [
        message,
      ]);
      await reject(
        "UPDATE conversations SET booking_request_id=$2 WHERE id=$1",
        [conversation, sameTenantBooking],
      );
      await db.query("UPDATE messages SET read_at=now() WHERE id=$1", [
        message,
      ]);
    });
    await testBookingQuotationMigration(
      t,
      admin,
      url,
      migrations,
      grantees,
      roles,
    );
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
}

// Replay current migrations separately so the earlier cutover checks retain their exact schema.
async function testBookingQuotationMigration(
  t: TestContext,
  admin: Pool,
  originalUrl: URL,
  migrations: string[],
  grantees: string,
  roles: string[],
) {
  const name = `em_booking_quote_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(originalUrl.href);
  url.pathname = name;
  const db = new Pool({ connectionString: url.href });

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${grantees}`,
    );
    await db.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${grantees}`,
    );
    const root = new URL("../../prisma/migrations/", import.meta.url);

    const wholeBooking = "20261226120000_whole_booking_confirmation";

    for (const migration of migrations.filter((name) => name < wholeBooking))
      await db.query(
        await readFile(new URL(`${migration}/migration.sql`, root), "utf8"),
      );

    await t.test(
      "whole booking migration upgrades the previous schema and preserves closed access",
      async () => {
        const checks =
          "select to_regclass('public.inquiry_feasibility_checks')::text as name";
        assert.equal(
          (await db.query(checks)).rows[0].name,
          "inquiry_feasibility_checks",
        );
        await db.query(
          await readFile(
            new URL(`${wholeBooking}/migration.sql`, root),
            "utf8",
          ),
        );
        assert.equal((await db.query(checks)).rows[0].name, null);

        for (const role of roles) {
          const {
            rows: [permissions],
          } = await db.query(
            `select has_table_privilege($1, 'event_days', 'insert,update,delete') as days,
            has_table_privilege($1, 'inquiry_event_briefs', 'select,insert,update,delete') as briefs,
            has_function_privilege($1, 'public.event_day_decision_scope(uuid)', 'execute') as scope`,
            [role],
          );
          assert.deepEqual(permissions, {
            days: false,
            briefs: false,
            scope: false,
          });
        }
      },
    );

    await t.test("booking quotation schema and client access", async () => {
      const columns = (
        await db.query(`SELECT column_name, udt_name, is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='booking_quotations' ORDER BY column_name`)
      ).rows;
      const expected =
        "id:uuid booking_request_id:uuid version:int4 status:quotation_status currency:currency_code terms:text? previous_quotation_id:uuid? down_payment_minor:int8? expiry_days:int4? customer_response:text? response_message:text? responded_at:timestamptz? responded_by:uuid? withdrawn_at:timestamptz? created_by:uuid sent_at:timestamptz? superseded_at:timestamptz? expired_at:timestamptz? created_at:timestamptz updated_at:timestamptz";
      assert.deepEqual(
        columns
          .map(
            ({ column_name, udt_name, is_nullable }) =>
              `${column_name}:${udt_name}${is_nullable === "YES" ? "?" : ""}`,
          )
          .sort(),
        expected.split(" ").sort(),
      );

      const sectionColumns = (
        await db.query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='event_days_quotations' ORDER BY column_name`,
        )
      ).rows.map((row) => row.column_name);

      assert.deepEqual(sectionColumns, [
        "booking_quotation_id",
        "created_at",
        "day_snapshot",
        "event_day_id",
        "id",
        "reviewed_at",
        "revision_reason",
        "updated_at",
      ]);
      const protection = (
        await db.query(
          `SELECT relrowsecurity, EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee=0) AS public_grant FROM pg_class WHERE oid='public.booking_quotations'::regclass`,
        )
      ).rows[0];
      assert.deepEqual(protection, {
        relrowsecurity: true,
        public_grant: false,
      });

      for (const role of roles) {
        assert.equal(
          (
            await db.query(
              `SELECT has_table_privilege($1,'public.booking_quotations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS granted`,
              [role],
            )
          ).rows[0].granted,
          false,
        );
        const client = await db.connect();

        try {
          await client.query(`SET ROLE "${role}"`);
          await assert.rejects(
            client.query("SELECT * FROM public.booking_quotations"),
            { code: "42501" },
          );
        } finally {
          await client.query("RESET ROLE");
          client.release();
        }
      }
    });

    await t.test(
      "booking quotation delivery and response constraints",
      async () => {
        const organizer = randomUUID(),
          customer = randomUUID(),
          actor = randomUUID(),
          outsider = randomUUID();
        const booking = randomUUID(),
          otherBooking = randomUUID(),
          day = randomUUID(),
          second = randomUUID(),
          otherDay = randomUUID();
        const header = randomUUID(),
          section = randomUUID(),
          secondSection = randomUUID(),
          item = randomUUID();
        await db.query(
          "INSERT INTO organizers(id,slug,name) VALUES($1,$2,'Test')",
          [organizer, `quote-${organizer}`],
        );
        await db.query(
          "INSERT INTO users(id,email,password_hash) VALUES($1,$4,'unused'),($2,$5,'unused'),($3,$6,'unused')",
          [
            customer,
            actor,
            outsider,
            `${customer}@example.test`,
            `${actor}@example.test`,
            `${outsider}@example.test`,
          ],
        );
        await db.query(
          "INSERT INTO organizer_memberships(organizer_id,user_id,role) VALUES($1,$2,'admin')",
          [organizer, actor],
        );
        await db.query(
          "INSERT INTO booking_requests(id,organizer_id,customer_id,time_zone) VALUES($1,$3,$4,'Asia/Manila'),($2,$3,$4,'Asia/Manila')",
          [booking, otherBooking, organizer, customer],
        );
        await db.query(
          "INSERT INTO event_days(id,booking_request_id,event_date) VALUES($1,$4,'2099-01-01'),($2,$4,'2099-01-02'),($3,$5,'2099-01-03')",
          [day, second, otherDay, booking, otherBooking],
        );

        const reject = async (sql: string, args: unknown[]) =>
          assert.rejects(db.query(sql, args), (error: unknown) => {
            assert.ok(
              ["23503", "23505", "23514", "P0001"].includes(
                (error as { code: string }).code,
              ),
            );

            return true;
          });

        const insertHeader =
          "INSERT INTO booking_quotations(id,booking_request_id,version,created_by) VALUES($1,$2,$3,$4)";
        const insertSection =
          "INSERT INTO event_days_quotations(id,booking_quotation_id,event_day_id,day_snapshot,reviewed_at) VALUES($1,$2,$3,'{}',now())";
        await db.query(insertHeader, [header, booking, 1, actor]);
        await reject(insertHeader, [randomUUID(), booking, 2, actor]);
        await reject(
          "UPDATE booking_quotations SET expiry_days=2 WHERE id=$1",
          [header],
        );
        await reject(
          "UPDATE booking_quotations SET down_payment_minor=0 WHERE id=$1",
          [header],
        );
        await reject(insertSection, [randomUUID(), header, otherDay]);
        await db.query(insertSection, [section, header, day]);
        await reject(insertSection, [randomUUID(), header, day]);
        await reject(
          "UPDATE booking_quotations SET status='sent',sent_at=now() WHERE id=$1",
          [header],
        );
        await db.query(insertSection, [secondSection, header, second]);
        await db.query(
          "INSERT INTO event_days_quotations_items(id,quotation_id,item_type,name,fixed_price_minor,sort_order) VALUES($1,$2,'fee','Fee',100,0)",
          [item, section],
        );
        await reject(
          "UPDATE booking_quotations SET status='sent',sent_at=now() WHERE id=$1",
          [header],
        );
        await db.query(
          `UPDATE event_days SET decision_at=now(), decision_by=$2,
             decision_snapshot=public.event_day_decision_scope(id) WHERE booking_request_id=$1`,
          [booking, actor],
        );
        await db.query(
          "UPDATE booking_quotations SET status='sent',sent_at=now() WHERE id=$1",
          [header],
        );
        await reject(insertHeader, [randomUUID(), booking, 1, actor]);
        await reject(
          "UPDATE booking_quotations SET terms='changed' WHERE id=$1",
          [header],
        );
        await reject(
          "UPDATE event_days_quotations SET day_snapshot='{}' WHERE id=$1",
          [section],
        );
        await reject(
          "UPDATE event_days_quotations_items SET fixed_price_minor=200 WHERE id=$1",
          [item],
        );
        await db.query(
          "UPDATE event_days SET starts_at='2099-01-01 14:00+08',ends_at='2099-01-01 15:00+08',status='scheduled' WHERE id=$1",
          [day],
        );
        const confirm =
          "INSERT INTO inquiry_event_briefs(booking_request_id,organizer_id,event_day_id,quotation_id,confirmed_by,rule_snapshot,evidence,tasks) VALUES($1,$2,$3,$4,$5,'{}','Agreement','[]')";
        await reject(confirm, [booking, organizer, day, section, actor]);
        await reject(
          "UPDATE booking_quotations SET customer_response='accepted',responded_by=$2,responded_at=now() WHERE id=$1",
          [header, outsider],
        );
        await db.query(
          "UPDATE booking_quotations SET customer_response='accepted',responded_by=$2,responded_at=now() WHERE id=$1",
          [header, customer],
        );
        await reject(
          "UPDATE booking_quotations SET customer_response='declined' WHERE id=$1",
          [header],
        );
        const review = randomUUID();
        await db.query(
          "INSERT INTO event_days_quotation_reviews(id,quotation_id,change_type,previous_snapshot,current_snapshot,changed_by) VALUES($1,$2,'guest_count','{}','{}',$3)",
          [review, section, customer],
        );
        await reject(confirm, [booking, organizer, day, section, actor]);
        await db.query(
          "UPDATE event_days_quotation_reviews SET status='no_revision_needed',reviewed_by=$2,reviewed_at=now() WHERE id=$1",
          [review, actor],
        );
        await db.query(
          "UPDATE booking_quotations SET withdrawn_at=now() WHERE id=$1",
          [header],
        );
        await reject(confirm, [booking, organizer, day, section, actor]);
        await reject(
          "UPDATE booking_quotations SET withdrawn_at=NULL WHERE id=$1",
          [header],
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT customer_response, withdrawn_at IS NOT NULL AS withdrawn FROM booking_quotations WHERE id=$1",
              [header],
            )
          ).rows,
          [{ customer_response: "accepted", withdrawn: true }],
        );
      },
    );
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
  }
}
