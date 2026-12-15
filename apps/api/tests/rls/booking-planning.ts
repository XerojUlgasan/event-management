import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { TestContext } from "node:test";
import { Pool } from "pg";
import { testDatabaseUrl } from "../helpers/set-test-config.js";

const migration = "20261212082000_simplify_booking_planning";
const eventDaysMigration = "20261213100000_event_day_management";
const staffTokenMigration = "20261215160000_staff_timeline_bearer";

const root = new URL("../../prisma/migrations/", import.meta.url);

const privateTables = [
  "booking_requests",
  "event_checklist_items",
  "event_customer_requirements",
  "event_days",
  "event_services",
  "event_timeline_items",
  "inquiry_feasibility_checks",
  "inquiry_consultations",
  "inquiry_workflows",
];

export async function testBookingPlanningSchema(t: TestContext) {
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  const admin = new Pool({ connectionString: url.href });
  const database = `em_booking_schema_${randomUUID().replaceAll("-", "")}`;
  url.pathname = database;
  const db = new Pool({ connectionString: url.href });

  try {
    await admin.query(`CREATE DATABASE "${database}"`);

    const roles = (
      await db.query<{ rolname: string }>(
        "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')",
      )
    ).rows.map(({ rolname }) => rolname);

    const migrations = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
      .sort();

    const apply = async (name: string) => {
      await db.query(
        await readFile(new URL(`${name}/migration.sql`, root), "utf8"),
      );
    };

    for (const name of migrations.filter(
      (name) => name <= eventDaysMigration,
    )) {
      if (name === migration) {
        // Reproduce Supabase default grants before creating the private tables.
        await db.query(
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${["PUBLIC", ...roles].join(",")}`,
        );
      }

      await apply(name);
    }

    await t.test("server retains access, PUBLIC has no grants", async () => {
      const tables = await db.query(
        `SELECT relname,relrowsecurity,relforcerowsecurity,
          EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee=0) AS public_access
         FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1)`,
        [privateTables],
      );
      assert.equal(tables.rowCount, privateTables.length);

      for (const table of tables.rows) {
        assert.equal(table.relrowsecurity, true, table.relname);
        assert.equal(table.relforcerowsecurity, false, table.relname);
        assert.equal(table.public_access, false, table.relname);
      }
    });

    for (const role of ["anon", "authenticated"]) {
      await t.test(
        `${role} cannot read or change planning records`,
        { skip: roles.includes(role) ? false : "Role absent" },
        async () => {
          const client = await db.connect();

          try {
            await client.query(`SET ROLE "${role}"`);

            for (const table of privateTables) {
              assert.equal(
                (
                  await client.query(
                    `SELECT has_table_privilege($1, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS granted`,
                    [table],
                  )
                ).rows[0].granted,
                false,
                table,
              );
              await assert.rejects(client.query(`SELECT * FROM ${table}`), {
                code: "42501",
              });
            }
          } finally {
            await client.query("RESET ROLE");
            client.release();
          }
        },
      );
    }

    const organizer = randomUUID(),
      other = randomUUID(),
      actor = randomUUID(),
      booking = randomUUID(),
      draft = randomUUID();
    await db.query(
      "INSERT INTO organizers(id,slug,name) VALUES ($1,'host','Host'),($2,'other','Other')",
      [organizer, other],
    );
    await db.query(
      "INSERT INTO users(id,email,password_hash) VALUES ($1,'schema@example.test','unused')",
      [actor],
    );
    await db.query(
      "INSERT INTO booking_requests(id,organizer_id,reference,submitted_at) VALUES ($1,$2,'DRAFT',NULL),($3,$4,'OTHER',NULL)",
      [booking, organizer, draft, other],
    );

    const reject = (code: string, sql: string, args: unknown[] = []) =>
      assert.rejects(db.query(sql, args), { code });

    await t.test(
      "booking columns, partial drafts and shared agreements",
      async () => {
        const columns = await db.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='booking_requests' ORDER BY column_name",
        );
        assert.deepEqual(
          columns.rows.map((row) => row.column_name),
          [
            "agreed_details",
            "created_at",
            "customer_id",
            "dates_are_alternatives",
            "event_type",
            "id",
            "inquiry_details",
            "organizer_id",
            "package_id",
            "reference",
            "status",
            "submission_key",
            "submitted_at",
            "time_zone",
            "updated_at",
            "venue_id",
          ],
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT inquiry_details, agreed_details FROM booking_requests WHERE id=$1",
              [booking],
            )
          ).rows[0],
          { inquiry_details: {}, agreed_details: {} },
        );
        await db.query(
          "UPDATE booking_requests SET inquiry_details=$2, customer_id=$3, event_type='Wedding', time_zone='Asia/Manila' WHERE id=$1",
          [booking, { contact: { name: "Alex" } }, actor],
        );
        await reject(
          "23514",
          "UPDATE booking_requests SET submitted_at=now() WHERE id=$1",
          [booking],
        );
        const inquiry = {
          contact: { name: "Alex", phoneNumber: "09000000000" },
          guestCount: 22,
        };
        const agreement = { guestCount: 30 };
        const key = randomUUID();
        const submitted = await db.query(
          `UPDATE booking_requests SET submitted_at=now(), submission_key=$2, inquiry_details=$3,
        agreed_details=$4, status='accepted' WHERE id=$1 RETURNING inquiry_details,agreed_details`,
          [booking, key, inquiry, agreement],
        );
        assert.deepEqual(submitted.rows[0], {
          inquiry_details: inquiry,
          agreed_details: agreement,
        });
        await reject(
          "23505",
          "INSERT INTO booking_requests(organizer_id,customer_id,reference,submission_key,submitted_at) VALUES ($1,$2,'RETRY',$3,NULL)",
          [organizer, actor, key],
        );
        await reject(
          "23514",
          "UPDATE booking_requests SET inquiry_details=$2 WHERE id=$1",
          [booking, { ...inquiry, services: [] }],
        );
        await reject(
          "23514",
          "UPDATE booking_requests SET agreed_details=$2 WHERE id=$1",
          [booking, { agreedScope: {} }],
        );
        await reject(
          "23514",
          "UPDATE booking_requests SET status='unknown' WHERE id=$1",
          [booking],
        );
      },
    );

    const request = randomUUID();
    const secondDay = randomUUID();
    const otherDay = randomUUID();
    await t.test(
      "days confirm in place, can postpone, and keep replacement and venue ownership",
      async () => {
        const replacement = randomUUID();
        const addRequest =
          "INSERT INTO event_days(id,booking_request_id,day) VALUES ($1,$2,$3)";
        await db.query(addRequest, [request, booking, "2099-01-01"]);
        await reject("23505", addRequest, [
          randomUUID(),
          booking,
          "2099-01-01",
        ]);
        await db.query(addRequest, [secondDay, booking, "2099-01-03"]);
        await db.query(addRequest, [otherDay, draft, "2099-01-03"]);
        await db.query(
          "UPDATE event_days SET starts_at='2099-01-01 23:00+08' WHERE id=$1",
          [request],
        );
        await reject(
          "23514",
          "UPDATE event_days SET status='scheduled' WHERE id=$1",
          [request],
        );
        await reject(
          "23514",
          "UPDATE event_days SET ends_at=starts_at WHERE id=$1",
          [request],
        );
        await db.query(
          "UPDATE event_days SET ends_at='2099-01-02 01:00+08',status='scheduled' WHERE id=$1",
          [request],
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT id, status, ends_at-starts_at=interval '2 hours' AS overnight FROM event_days WHERE id=$1",
              [request],
            )
          ).rows,
          [{ id: request, status: "scheduled", overnight: true }],
        );
        await reject(
          "23514",
          "UPDATE event_days SET status='requested' WHERE id=$1",
          [request],
        );
        await db.query("UPDATE event_days SET status='postponed' WHERE id=$1", [
          request,
        ]);
        await db.query(
          "INSERT INTO event_days(id,booking_request_id,day,status,starts_at,ends_at) VALUES ($1,$2,'2099-01-05','scheduled','2099-01-05 14:00+08','2099-01-05 16:00+08')",
          [replacement, booking],
        );
        const move =
          "UPDATE event_days SET status='moved',replacement_event_day_id=$2 WHERE id=$1";
        await reject("23514", move, [request, secondDay]);
        await reject("23514", move, [request, request]);
        await reject("23503", move, [request, otherDay]);
        await db.query(move, [request, replacement]);
        await db.query("UPDATE event_days SET status='cancelled' WHERE id=$1", [
          replacement,
        ]);

        const venue = randomUUID();
        await db.query(
          "INSERT INTO venues(id,organizer_id,name,slug) VALUES ($1,$2,'Foreign venue','foreign-venue')",
          [venue, other],
        );
        await reject(
          "23503",
          "UPDATE event_days SET venue_id=$2,venue_organizer_id=$3,venue_name='Foreign venue' WHERE id=$1",
          [secondDay, venue, other],
        );
      },
    );

    await t.test(
      "service ownership, pricing and withdrawal preserve the customer request",
      async () => {
        const service = randomUUID(),
          foreign = randomUUID();
        await db.query(
          `INSERT INTO services(id,organizer_id,name,slug,description)
        VALUES ($1,$2,'Photo','photo',''),($3,$4,'Video','video','')`,
          [service, organizer, foreign, other],
        );
        const add = `INSERT INTO event_services(organizer_id,booking_request_id,service_id,service_name,requested_hours,added_by,pricing)
        VALUES ($1,$2,$3,$4,1.5,'customer',$5) RETURNING id`;
        const pricing = {
          hourlyRatePesos: 500,
          fixedPricePesos: 1000,
          includedHours: 2,
        };
        const assignment =
          "INSERT INTO event_services(organizer_id,booking_request_id,event_day_id,service_id,service_name,added_by) VALUES ($1,$2,$3,$4,'Photo','organizer')";
        await db.query(assignment, [organizer, booking, request, service]);
        await db.query(assignment, [organizer, booking, secondDay, service]);
        await reject("23505", assignment, [
          organizer,
          booking,
          secondDay,
          service,
        ]);
        await reject("23503", assignment, [
          organizer,
          booking,
          otherDay,
          service,
        ]);
        const args = [organizer, booking, service, "Photo", pricing];
        const { id } = (await db.query(add, args)).rows[0];
        await reject("23505", add, args);
        await reject("23503", add, [
          organizer,
          booking,
          foreign,
          "Video",
          null,
        ]);
        await reject("23503", add, [other, booking, foreign, "Video", null]);
        await db.query(add, [organizer, booking, null, "Host", null]);
        await reject("23505", add, [organizer, booking, null, " host ", null]);
        await reject(
          "23514",
          "UPDATE event_services SET requested_hours=0 WHERE id=$1",
          [id],
        );
        await reject(
          "23514",
          "UPDATE event_services SET added_by='admin' WHERE id=$1",
          [id],
        );
        await reject(
          "23514",
          "UPDATE event_services SET pricing=$2 WHERE id=$1",
          [id, { ...pricing, includedHours: null }],
        );
        const offer = { ...pricing, hourlyRatePesos: 750, totalHours: 3 };
        await reject(
          "23514",
          "UPDATE event_services SET offer=$2 WHERE id=$1",
          [id, pricing],
        );
        await db.query("UPDATE event_services SET offer=$2 WHERE id=$1", [
          id,
          offer,
        ]);
        await db.query("UPDATE services SET name='Changed' WHERE id=$1", [
          service,
        ]);
        assert.deepEqual(
          (
            await db.query(
              "UPDATE event_services SET offer=NULL WHERE id=$1 RETURNING service_name,requested_hours,pricing",
              [id],
            )
          ).rows[0],
          { service_name: "Photo", requested_hours: "1.5", pricing },
        );
      },
    );

    await t.test(
      "workflow keeps the private quote, one check per group and independent appointments",
      async () => {
        const details = { quotationDraft: { revision: randomUUID() } };
        await db.query(
          "INSERT INTO inquiry_workflows(organizer_id,booking_request_id,details) VALUES ($1,$2,$3)",
          [organizer, booking, details],
        );

        for (const key of ["agreedScope", "feasibilityChecks", "consultation"])
          await reject(
            "23514",
            "UPDATE inquiry_workflows SET details=$2 WHERE booking_request_id=$1",
            [booking, { ...details, [key]: null }],
          );

        await reject(
          "23514",
          "UPDATE inquiry_workflows SET details=$2 WHERE booking_request_id=$1",
          [booking, { quotationDraft: {} }],
        );
        const check =
          "INSERT INTO inquiry_feasibility_checks(organizer_id,booking_request_id,event_day_id,check_type) VALUES ($1,$2,$3,$4)";
        await reject("23503", check, [
          other,
          booking,
          secondDay,
          "date_and_crew",
        ]);
        await reject("23503", check, [
          organizer,
          booking,
          otherDay,
          "date_and_crew",
        ]);
        await reject("23514", check, [
          organizer,
          booking,
          secondDay,
          "invalid",
        ]);
        await reject("23514", check, [
          organizer,
          booking,
          null,
          "date_and_crew",
        ]);
        await reject("23514", check, [organizer, booking, secondDay, "budget"]);
        await db.query(check, [organizer, booking, secondDay, "date_and_crew"]);
        await reject("23505", check, [
          organizer,
          booking,
          secondDay,
          "date_and_crew",
        ]);
        await db.query(check, [organizer, booking, null, "budget"]);
        await reject("23505", check, [organizer, booking, null, "budget"]);
        await reject(
          "23514",
          "UPDATE inquiry_feasibility_checks SET status='review_needed', checked_by=$1, checked_at=now()",
          [actor],
        );
        await reject(
          "23514",
          "UPDATE inquiry_feasibility_checks SET is_stale=true",
        );
        const snapshot = [{ label: "Guests", value: "22" }];
        await db.query(
          "UPDATE inquiry_feasibility_checks SET status='works', checked_by=$1, checked_at=now(), scope_snapshot=$2",
          [actor, JSON.stringify(snapshot)],
        );
        assert.deepEqual(
          (
            await db.query(
              "UPDATE inquiry_feasibility_checks SET is_stale=true RETURNING scope_snapshot",
            )
          ).rows[0].scope_snapshot,
          snapshot,
        );
        const appointment = `INSERT INTO inquiry_consultations(organizer_id,booking_request_id,type,scheduled_at,time_zone,location,created_by)
        VALUES ($1,$2,$3,'2099-02-01 12:00+08','Asia/Manila',$4,$5)`;
        await reject("23503", appointment, [
          other,
          booking,
          "call",
          "https://example.test",
          actor,
        ]);
        await reject("23514", appointment, [
          organizer,
          booking,
          "invalid",
          "Hall A",
          actor,
        ]);
        await db.query(appointment, [
          organizer,
          booking,
          "call",
          "https://example.test",
          actor,
        ]);
        await db.query(appointment, [
          organizer,
          booking,
          "visit",
          "Hall A",
          actor,
        ]);
        await reject(
          "23514",
          "UPDATE inquiry_consultations SET status='unknown'",
        );
        await db.query(
          "UPDATE inquiry_consultations SET status='cancelled' WHERE type='call'",
        );
        await db.query(
          "UPDATE inquiry_consultations SET status='completed', decisions='Private' WHERE type='visit'",
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT type,status,decisions FROM inquiry_consultations ORDER BY type",
            )
          ).rows,
          [
            { type: "call", status: "cancelled", decisions: null },
            { type: "visit", status: "completed", decisions: "Private" },
          ],
        );
      },
    );

    await t.test(
      "draft removal cleans up requested dates and services",
      async () => {
        await db.query(
          "INSERT INTO event_days(booking_request_id,day) VALUES ($1,'2099-03-02')",
          [draft],
        );
        await db.query(
          "INSERT INTO event_services(organizer_id,booking_request_id,service_name,added_by) VALUES ($1,$2,'Custom','customer')",
          [other, draft],
        );
        await db.query(
          "DELETE FROM event_days WHERE booking_request_id=$1 AND status='requested'",
          [draft],
        );
        await db.query(
          "DELETE FROM booking_requests WHERE id=$1 AND submitted_at IS NULL",
          [draft],
        );
        assert.equal(
          (
            await db.query(
              "SELECT id FROM event_services WHERE booking_request_id=$1",
              [draft],
            )
          ).rowCount,
          0,
        );
      },
    );

    await t.test(
      "staff link migration removes nonces, preserves the timeline, and protects tokens",
      async () => {
        for (const name of migrations.filter(
          (name) => name > eventDaysMigration && name < staffTokenMigration,
        ))
          await apply(name);

        const day = randomUUID();
        const finishedAt = "2099-05-01T10:30:00.000Z";
        await db.query(
          `INSERT INTO event_days(id,booking_request_id,day,starts_at,ends_at,status,staff_link_nonce)
         VALUES ($1,$2,'2099-05-01','2099-05-01T10:00Z','2099-05-01T11:00Z','scheduled',$3)`,
          [day, booking, randomUUID()],
        );
        await db.query(
          `INSERT INTO event_timeline_items(event_day_id,activity,scheduled_at,status,finished_at)
         VALUES ($1,'Sound check','2099-05-01T10:00Z','completed',$2)`,
          [day, finishedAt],
        );

        await apply(staffTokenMigration);

        const oldColumn = await db.query(
          `SELECT column_name FROM information_schema.columns
         WHERE table_schema='public' AND table_name='event_days' AND column_name='staff_link_nonce'`,
        );
        assert.equal(oldColumn.rowCount, 0);

        const persisted = await db.query(
          `SELECT d.booking_request_id, d.day::text, d.starts_at, d.ends_at,
          d.status AS day_status, d.staff_link_token, i.activity, i.scheduled_at,
          i.status AS activity_status, i.finished_at
         FROM event_days d JOIN event_timeline_items i ON i.event_day_id=d.id
         WHERE d.id=$1`,
          [day],
        );
        assert.deepEqual(persisted.rows, [
          {
            booking_request_id: booking,
            day: "2099-05-01",
            starts_at: new Date("2099-05-01T10:00Z"),
            ends_at: new Date("2099-05-01T11:00Z"),
            day_status: "scheduled",
            staff_link_token: null,
            activity: "Sound check",
            scheduled_at: new Date("2099-05-01T10:00Z"),
            activity_status: "completed",
            finished_at: new Date(finishedAt),
          },
        ]);
        const token = randomBytes(32).toString("base64url");
        await db.query(
          "UPDATE event_days SET staff_link_token=$1 WHERE id=$2",
          [token, day],
        );
        await reject(
          "23505",
          "UPDATE event_days SET staff_link_token=$1 WHERE booking_request_id=$2 AND id<>$3",
          [token, booking, day],
        );
        const protection = await db.query(
          `SELECT c.relrowsecurity,
          EXISTS (SELECT FROM aclexplode(c.relacl) WHERE grantee=0) AS public_grant,
          EXISTS (SELECT FROM aclexplode(a.attacl) WHERE grantee=0) AS public_column_grant
         FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
         WHERE c.oid='public.event_days'::regclass AND a.attname='staff_link_token'`,
        );
        assert.deepEqual(protection.rows, [
          {
            relrowsecurity: true,
            public_grant: false,
            public_column_grant: false,
          },
        ]);

        for (const role of roles) {
          const client = await db.connect();

          try {
            await client.query(`SET ROLE "${role}"`);
            const grants = await client.query(
              `SELECT has_column_privilege('public.event_days','staff_link_token','SELECT,INSERT,UPDATE,REFERENCES') AS granted`,
            );
            assert.equal(grants.rows[0].granted, false, role);
            await assert.rejects(
              client.query("SELECT staff_link_token FROM event_days"),
              { code: "42501" },
            );
            await assert.rejects(
              client.query("UPDATE event_days SET staff_link_token=NULL"),
              { code: "42501" },
            );
          } finally {
            await client.query("RESET ROLE");
            client.release();
          }
        }
      },
    );
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
}
