import {
  revisePackageFixture,
  reviseVenueFixture,
  insertVenueFixture,
} from "./helpers/catalog-versions.js";
import { currentCatalog } from "../src/data/catalog/catalog-version.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { DB } from "../src/db/types.js";
import { catalogSlug } from "@event-management/contracts/catalog-slug";
import fixtures from "../../../scripts/salikha-fixtures.json" with { type: "json" };
import { seedAssetUpload } from "../src/db/seed/asset-upload.js";
import { startSeedStorage } from "./helpers/seed-storage.js";
import { seedCalendar } from "../src/db/seed/calendar.js";
import { scenarioId } from "../src/db/seed/context.js";
import { hasCatalogMediaReferenceData } from "../src/data/catalog-media/has-catalog-media-reference.js";
import { listStaleCatalogMediaData } from "../src/data/catalog-media/list-stale-catalog-media.js";
import { cleanupCatalogMediaService } from "../src/services/catalog-media/cleanup-catalog-media.js";
import { seedVenueListings, seedVenue } from "../src/db/seed/venues.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import {
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";

const database = `em_seed_test_${randomUUID().replaceAll("-", "")}`;

const workspaceDirectory = fileURLToPath(new URL("../../../", import.meta.url));

let admin: Pool;
let pool: Pool;
let created = false;
let storage: Awaited<ReturnType<typeof startSeedStorage>>;
let db: typeof import("../src/db/client.js").db;

async function applyMigrations(target: Pool) {
  const migrations = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(migrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await target.query(
      await readFile(
        new URL(`${entry.name}/migration.sql`, migrations),
        "utf8",
      ),
    );
  }
}

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  created = true;
  pool = new Pool({ ...connection, database, options: testOrganizerOptions });
  await applyMigrations(pool);
  storage = await startSeedStorage();
  setTestConfig({
    ...storage.env,
    SUPABASE_DB_URL: testDatabaseUrl(database),
    XENDIT_SECRET_KEY: "test-key",
  });
  ({ db } = await import("../src/db/client.js"));
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    if (created) await admin.query(`DROP DATABASE "${database}"`);

    await admin.end();
  }
});

after(async () => {
  await storage?.close();
});

async function runSeed(
  target: string,
  args: string[] = [],
  clock = new Date().toISOString(),
) {
  const preload = new URL("./helpers/seed-r2-preload.ts", import.meta.url);
  await promisify(execFile)("pnpm", ["db:seed", ...args], {
    cwd: workspaceDirectory,
    env: {
      ...process.env,
      ...storage.env,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${import.meta.resolve("tsx")} --import=${preload.href}`,
      SEED_TEST_R2_ORIGIN: storage.origin,
      S3_API_URL: `${storage.origin}/cdn-cgi/local/r2/s3`,
      SUPABASE_DB_URL: testDatabaseUrl(target),
      SEED_CLOCK: clock,
      FIREBASE_PROJECT_ID: "",
      FIREBASE_CLIENT_EMAIL: "",
      FIREBASE_PRIVATE_KEY: "",
      GOOGLE_APPLICATION_CREDENTIALS: "",
      FIREBASE_AUTH_EMULATOR_HOST: "",
    },
  });
}

const expectedCounts = {
  users: 14,
  organizers: 3,
  organizer_memberships: 3,
  business_information: 3,
  organizer_subscriptions: 3,
  organizer_subscription_payments: 12,
  packages: 36,
  package_versions: 54,
  package_version_services: 135,
  package_version_venues: 54,
  services: 45,
  service_versions: 60,
  venues: 15,
  venue_versions: 20,
  venue_reservations: 0,
  showcase_records: 12,
  media_assets: 321,
  booking_requests: 60,
  booking_request_status_history: 138,
  inquiry_workflows: 42,
  inquiry_consultations: 24,
  event_days: 84,
  event_days_package: 66,
  event_days_venue: 22,
  event_days_services: 180,
  event_day_change_requests: 18,
  booking_quotations: 48,
  event_days_quotations: 66,
  event_days_quotations_items: 264,
  event_days_quotation_reviews: 15,
  booking_payments: 24,
  booking_quotation_credits: 6,
  inquiry_event_briefs: 27,
  event_checklist_items: 108,
  event_customer_requirements: 54,
  event_timeline_items: 162,
  conversations: 60,
  messages: 600,
  message_images: 36,
  notifications: 270,
  audit_events: 360,
  sessions: 0,
  background_jobs: 0,
  notification_emails: 0,
  xendit_webhook_events: 0,
} satisfies Record<keyof DB, number>;

test("seed uses adjacent Manila calendar months across leap days and year boundaries", () => {
  for (const [clock, start, today, end] of [
    ["2028-01-31T16:00:00Z", "2028-01-01", "2028-02-01", "2028-03-31"],
    ["2028-02-29T15:59:59Z", "2028-01-01", "2028-02-29", "2028-03-31"],
    ["2026-12-31T15:59:59Z", "2026-11-01", "2026-12-31", "2027-01-31"],
    ["2026-12-31T16:00:00Z", "2026-12-01", "2027-01-01", "2027-02-28"],
    ["2027-01-31T15:59:59Z", "2026-12-01", "2027-01-31", "2027-02-28"],
  ]) {
    const c = seedCalendar(new Date(clock));
    assert.deepEqual([c.start, c.today, c.end], [start, today, end]);
    const months = new Set<string>();

    for (let i = 0; i < 60; i++) {
      const first = c.eventDate(i, 0);
      const second = c.eventDate(i, 1);
      assert.ok(first >= start && first < second && second <= end);
      assert.ok(c.submittedAt(i) >= new Date(`${start}T00:00:00+08:00`));
      assert.ok(c.submittedAt(i) < new Date(`${first}T09:00:00+08:00`));
      assert.ok(c.submittedAt(i) < new Date(clock));
      months.add(first.slice(0, 7));
    }

    assert.equal(months.size, 3);
  }
});

const tables = [
  "users",
  "sessions",
  "packages",
  "package_versions",
  "service_versions",
  "venue_versions",
  "media_assets",
  "services",
  "venues",
  "booking_requests",
  "booking_request_status_history",
  "conversations",
  "messages",
  "event_days",
  "event_days_venue",
  "event_days_package",
  "event_days_services",
  "booking_quotations",
  "event_days_quotations",
  "event_days_quotations_items",
  "event_days_quotation_reviews",
  "inquiry_event_briefs",
  "notifications",
  "audit_events",
  "showcase_records",
] as const;

async function ids() {
  const snapshot: Record<string, string[]> = {};

  for (const table of tables) {
    const result = await pool.query<{ id: string }>(
      `SELECT ${table === "event_days_venue" || table === "event_days_package" || table === "inquiry_event_briefs" ? "event_day_id" : "id"} AS id FROM ${table} ORDER BY 1`,
    );
    snapshot[table] = result.rows.map((row) => row.id);
  }

  for (const table of ["packages", "services", "venues"]) {
    const result = await pool.query<{ row: string }>(
      `SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY id`,
    );
    snapshot[`${table}_rows`] = result.rows.map(({ row }) => row);
  }

  return snapshot;
}

test("venue seed sets prices, streams organizer-owned photos, and preserves edits on rerun", async () => {
  await runSeed(database);
  const { app } = await import("../src/app.js");
  const seededVenues = await db
    .selectFrom(currentCatalog("venues", "venues"))
    .selectAll()
    .orderBy("slug")
    .execute();
  assert.equal(seededVenues.length, 15);
  assert.equal(new Set(seededVenues.map((venue) => venue.location)).size, 3);
  assert.equal(new Set(seededVenues.map((venue) => venue.max_guests)).size, 7);
  const checksums = new Set<string>();

  for (const venue of seededVenues) {
    assert.equal(
      venue.id,
      scenarioId(`venue:${venue.organizer_id}:${venue.slug}`),
    );
    assert.ok(
      venue.published_at && !venue.archived_at && (venue.max_guests ?? 0) > 0,
    );
    assert.ok(
      (venue.fixed_price_pesos ?? 0) > 0,
      `${venue.name} needs a demo price`,
    );

    assert.ok((venue.description ?? "").length > 100);
    assert.equal(venue.gallery_media_ids.length, 2);
    assert.ok(venue.gallery_media_ids.includes(venue.thumbnail_media_id!));

    for (const mediaId of venue.gallery_media_ids) {
      const media = await db
        .selectFrom("media_assets")
        .selectAll()
        .where("id", "=", mediaId)
        .executeTakeFirstOrThrow();
      assert.equal(media.organizer_id, venue.organizer_id);
      assert.equal(media.source, "upload");
      assert.ok(
        media.storage_key &&
          media.storage_key.startsWith(`venues/${venue.id}/images/`),
      );
      const response = await app.request(`/v1/catalog-media/${mediaId}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/jpeg");
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length, media.byte_size);
      assert.deepEqual(bytes, storage.objects.get(media.storage_key)?.bytes);
      checksums.add(createHash("sha256").update(bytes).digest("hex"));
    }
  }

  assert.equal(checksums.size, 6);

  const venue = seededVenues.find((v) =>
    seedVenueListings.some((example) => example.name === v.name),
  )!;

  const thumbnailId = venue.thumbnail_media_id;
  assert.ok(thumbnailId);

  const galleryId = venue.gallery_media_ids.find((id) => id !== thumbnailId);

  assert.ok(galleryId);
  const otherOrganizer = randomUUID();
  await db
    .insertInto("organizers")
    .values({ id: otherOrganizer, slug: "other", name: "Other Organizer" })
    .execute();

  await db.transaction().execute((trx) =>
    seedVenue(trx, {
      organizerId: otherOrganizer,
      now: new Date(),
      venueIndex: seedVenueListings.findIndex(
        ({ name }) => name === venue.name,
      ),
    }),
  );

  const otherVenue = await db
    .selectFrom(currentCatalog("venues", "venues"))
    .selectAll()
    .where("organizer_id", "=", otherOrganizer)
    .where("slug", "=", venue.slug)
    .executeTakeFirstOrThrow();
  assert.notEqual(otherVenue.id, venue.id);
  assert.notEqual(otherVenue.thumbnail_media_id, thumbnailId);

  await pool.query("UPDATE venues SET gallery_media_ids=$2 WHERE id=$1", [
    venue.id,
    [galleryId],
  ]);
  assert.equal(
    (await app.request(`/v1/catalog-media/${thumbnailId}`)).status,
    200,
  );
  await reviseVenueFixture(db, venue.id, { published_at: null });
  assert.equal(
    (await app.request(`/v1/catalog-media/${thumbnailId}`)).status,
    404,
  );
  await reviseVenueFixture(db, venue.id, {
    name: "Edited venue",
    slug: "edited-venue",
    archived_at: new Date(),
    published_at: venue.published_at,
    fixed_price_pesos: venue.fixed_price_pesos! + 1,
  });
  const edited = await db
    .selectFrom(currentCatalog("venues", "venues"))
    .selectAll()
    .where("id", "=", venue.id)
    .executeTakeFirstOrThrow();
  const login = await app.request("/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "customer1@gmail.com",
      password: fixtures.password,
    }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("em_session="));
  const customer = await login.json();

  const beforeRerun = await ids();
  const writesBeforeRerun = storage.writes;
  await runSeed(database);
  const me = await app.request("/v1/me", { headers: { Cookie: cookie! } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).id, customer.id);
  assert.deepEqual(await ids(), beforeRerun);
  assert.equal(storage.writes, writesBeforeRerun);
  assert.deepEqual(
    await db
      .selectFrom(currentCatalog("venues", "venues"))
      .selectAll()
      .where("id", "=", venue.id)
      .executeTakeFirstOrThrow(),
    edited,
  );

  await pool.query("UPDATE venues SET gallery_media_ids=$2 WHERE id=$1", [
    otherVenue.id,
    [thumbnailId, galleryId],
  ]);

  for (const id of [thumbnailId, galleryId]) {
    // The archived venue retains its photos. A published cross-organizer gallery cannot serve them.
    assert.equal((await app.request(`/v1/catalog-media/${id}`)).status, 404);
    assert.ok(await hasCatalogMediaReferenceData(db, id));
  }

  await pool.query(
    "UPDATE media_assets SET created_at='2000-01-01' WHERE id=ANY($1::uuid[])",
    [[thumbnailId, galleryId]],
  );
  const stale = await listStaleCatalogMediaData(
    db,
    new Date("2001-01-01"),
    100,
  );
  assert.ok(stale.every(({ id }) => id !== thumbnailId && id !== galleryId));
  const deletesBeforeCleanup = storage.deletes;
  await cleanupCatalogMediaService(db, [thumbnailId, galleryId]);
  assert.equal(storage.deletes, deletesBeforeCleanup);
  assert.equal(
    (
      await pool.query("SELECT id FROM media_assets WHERE id=ANY($1::uuid[])", [
        [thumbnailId, galleryId],
      ])
    ).rowCount,
    2,
  );
});

test("seed uploads recover identical objects left by rollback and preserve conflicting bytes", async () => {
  const file = "showcases/garden-ceremony.jpg";
  await db
    .insertInto("organizers")
    .values({
      id: testOrganizerId,
      slug: "styled-by-amac",
      name: "Styled by AMAC",
    })
    .onConflict((conflict) => conflict.column("id").doNothing())
    .execute();
  const input = {
    file,
    id: randomUUID(),
    createdBy: null,
    organizerId: testOrganizerId,
  };
  const key = `showcase-media/${input.id}`;

  await assert.rejects(
    db.transaction().execute(async (trx) => {
      await seedAssetUpload(trx, input);
      throw new Error("simulated SQL rollback");
    }),
    /simulated SQL rollback/,
  );

  const selectMedia = () =>
    pool.query("SELECT id, storage_key FROM media_assets WHERE id = $1", [
      input.id,
    ]);

  assert.equal((await selectMedia()).rowCount, 0);
  const interrupted = storage.objects.get(key);
  assert.ok(interrupted);

  storage.objects.set(key, {
    ...interrupted,
    bytes: Buffer.from("different file"),
  });
  await assert.rejects(
    db.transaction().execute((trx) => seedAssetUpload(trx, input)),
    /Could not upload seed asset/,
  );
  assert.equal((await selectMedia()).rowCount, 0);
  assert.equal(storage.objects.get(key)?.bytes.toString(), "different file");

  storage.objects.set(key, interrupted);
  assert.equal(
    await db.transaction().execute((trx) => seedAssetUpload(trx, input)),
    input.id,
  );
  assert.deepEqual((await selectMedia()).rows, [
    { id: input.id, storage_key: key },
  ]);

  await pool.query("UPDATE media_assets SET storage_key = $1 WHERE id = $2", [
    `showcase-media/${randomUUID()}`,
    input.id,
  ]);
  const writesBeforeCollision = storage.writes;
  await assert.rejects(
    db.transaction().execute((trx) => seedAssetUpload(trx, input)),
    /Seed asset ID is already used by different media/,
  );
  assert.equal(storage.writes, writesBeforeCollision);
  assert.deepEqual(storage.objects.get(key), interrupted);
});

test("venue seed reuses an owned listing with the fixture slug", async () => {
  const organizerId = randomUUID();
  const venueId = randomUUID();
  const slug = catalogSlug(seedVenueListings[0].name);
  await pool.query(
    "INSERT INTO organizers (id, slug, name) VALUES ($1, $2, $3)",
    [organizerId, "venue-slug-collision", "Existing venue owner"],
  );
  await insertVenueFixture(db, {
    id: venueId,
    organizer_id: organizerId,
    slug: slug,
    name: "Organizer venue",
    fixed_price_pesos: 42000,
  });

  const writesBefore = storage.writes;

  const stored = await db
    .transaction()
    .execute((trx) =>
      seedVenue(trx, { organizerId, now: new Date(), venueIndex: 0 }),
    );

  assert.equal(stored.id, venueId);
  assert.equal(stored.organizer_id, organizerId);
  assert.equal(stored.fixed_price_pesos, 42000);
  assert.equal(stored.name, "Organizer venue");
  assert.equal(storage.writes, writesBefore);
});

test("standard seed provisions and preserves the three-organizer rollout", async () => {
  const rolloutDatabase = `${database}_rollout`;
  await admin.query(`CREATE DATABASE "${rolloutDatabase}"`);
  const rolloutPool = new Pool({
    connectionString: testDatabaseUrl(rolloutDatabase),
  });

  try {
    await applyMigrations(rolloutPool);
    const originalWrites = storage.writes;
    await assert.rejects(
      runSeed(rolloutDatabase, ["--unknown"]),
      /Usage: pnpm db:seed/,
    );
    assert.equal(
      (await rolloutPool.query("SELECT id FROM organizers")).rowCount,
      0,
    );
    assert.equal(storage.writes, originalWrites);

    await rolloutPool.query(
      "INSERT INTO users (email, display_name, firebase_uid) VALUES ($1, $2, 'unrelated-collision-test')",
      [" ADMIN1@GMAIL.COM ", "Unrelated customer"],
    );
    await assert.rejects(
      runSeed(rolloutDatabase),
      /Rollout account email or identity is already in use/,
    );
    assert.deepEqual(
      (await rolloutPool.query("SELECT email, role, display_name FROM users"))
        .rows,
      [
        {
          email: " ADMIN1@GMAIL.COM ",
          role: "customer",
          display_name: "Unrelated customer",
        },
      ],
    );
    assert.equal(
      (await rolloutPool.query("SELECT id FROM organizers")).rowCount,
      0,
    );
    assert.equal(storage.writes, originalWrites);
    await rolloutPool.query("DELETE FROM users");

    await rolloutPool.query(
      "INSERT INTO organizers (id, slug, name) VALUES ($1, $2, $3)",
      [testOrganizerId, "reserved-id-collision", "Unrelated organizer"],
    );
    await assert.rejects(
      runSeed(rolloutDatabase),
      /Rollout organizer identity is already in use/,
    );
    assert.equal((await rolloutPool.query("SELECT id FROM users")).rowCount, 0);
    assert.equal(storage.writes, originalWrites);
    await rolloutPool.query("DELETE FROM organizers");

    const february = "2028-01-31T16:00:00Z";
    const march = "2028-03-15T04:00:00Z";
    await runSeed(rolloutDatabase, [], february);
    const totals: Record<string, number> = {};

    for (const table of Object.keys(expectedCounts)) {
      totals[table] = (
        await rolloutPool.query(`SELECT count(*)::int AS n FROM ${table}`)
      ).rows[0].n;
    }

    assert.deepEqual(totals, expectedCounts);
    const dates = await rolloutPool.query(
      `SELECT DISTINCT to_char(event_date,'YYYY-MM') AS month FROM event_days ORDER BY 1`,
    );
    assert.deepEqual(
      dates.rows.map((r) => r.month),
      ["2028-01", "2028-02", "2028-03"],
    );
    const pairs = await rolloutPool.query(
      `SELECT organizer_id,customer_id,count(*)::int AS n FROM booking_requests GROUP BY 1,2`,
    );
    assert.equal(pairs.rowCount, 30);
    assert.ok(pairs.rows.every((r) => r.n === 2));
    const states = await rolloutPool.query(
      `SELECT status,count(*)::int AS n FROM booking_requests GROUP BY 1`,
    );
    assert.deepEqual(
      Object.fromEntries(states.rows.map((r) => [r.status, r.n])),
      {
        accepted: 27,
        under_review: 12,
        needs_details: 9,
        declined: 6,
        cancelled: 6,
      },
    );
    const changes = await rolloutPool.query(
      `SELECT status,count(*)::int AS n FROM event_day_change_requests GROUP BY 1`,
    );
    assert.deepEqual(
      Object.fromEntries(changes.rows.map((r) => [r.status, r.n])),
      { approved: 3, declined: 9, pending: 6 },
    );
    const invalidRequests = await rolloutPool.query(`
      SELECT r.id FROM event_day_change_requests r
      JOIN booking_requests b ON b.id = r.booking_request_id
      JOIN event_days d ON d.id = r.event_day_id
      WHERE r.requested_by IS DISTINCT FROM b.customer_id
        OR (r.status = 'pending' AND r.source_day_updated_at IS DISTINCT FROM d.updated_at)
        OR (r.kind = 'reschedule' AND r.payload->>'proposedDate' <> (d.event_date + 2)::text)
    `);
    assert.deepEqual(invalidRequests.rows, []);
    const coverage = await rolloutPool.query(
      `SELECT count(distinct event_type)::int AS n FROM booking_requests`,
    );
    assert.equal(coverage.rows[0].n, 7);
    const invalid = await rolloutPool.query(`
      SELECT 'credit' AS issue,c.booking_payment_id AS id FROM booking_quotation_credits c
      JOIN booking_payments p ON p.id=c.booking_payment_id
      JOIN booking_quotations q ON q.id=c.booking_quotation_id
      WHERE p.status<>'paid' OR p.amount_minor<>c.amount_minor OR p.booking_request_id<>q.booking_request_id
        OR q.previous_quotation_id IS DISTINCT FROM p.booking_quotation_id OR p.paid_at>c.created_at
      UNION ALL
      SELECT 'payment',p.id FROM booking_payments p JOIN booking_quotations q ON q.id=p.booking_quotation_id
      WHERE NOT q.down_payment_required OR q.customer_response IS DISTINCT FROM 'accepted'
        OR p.amount_minor<>q.down_payment_minor OR p.created_at<q.responded_at
        OR p.checkout_url IS NOT NULL OR p.xendit_session_id IS NOT NULL
      UNION ALL
      SELECT 'booking',b.id FROM booking_requests b WHERE b.status IS DISTINCT FROM
        (SELECT h.status FROM booking_request_status_history h WHERE h.booking_request_id=b.id ORDER BY created_at DESC LIMIT 1)
      UNION ALL
      SELECT 'schedule',d.id FROM event_days d JOIN booking_requests b ON d.booking_request_id=b.id
      WHERE d.event_date<>(d.starts_at AT TIME ZONE 'Asia/Manila')::date OR d.starts_at<b.submitted_at
        OR d.starts_at>=d.ends_at OR d.ends_at>='2028-04-01T00:00:00+08:00'
      UNION ALL
      SELECT 'preparation',b.event_day_id FROM inquiry_event_briefs b JOIN event_days d ON b.event_day_id=d.id
      WHERE b.confirmed_at>=d.starts_at
        OR (SELECT count(*) FROM event_checklist_items WHERE booking_id=b.booking_request_id)<>6
        OR (SELECT count(*) FROM event_customer_requirements WHERE booking_id=b.booking_request_id)<>3
        OR (SELECT count(*) FROM event_timeline_items WHERE event_day_id=d.id AND scheduled_at>=d.starts_at AND scheduled_at<d.ends_at)<>6
      UNION ALL
      SELECT 'conversation',c.id FROM conversations c WHERE c.updated_at<(SELECT max(created_at) FROM messages WHERE conversation_id=c.id)
      UNION ALL
      SELECT 'message image',i.id FROM message_images i JOIN messages m ON m.id=i.message_id
        WHERE i.storage_key<>'messages/'||m.conversation_id||'/'||i.id||'.jpg'
    `);
    assert.deepEqual(invalid.rows, []);

    for (const row of (
      await rolloutPool.query(
        "SELECT storage_key,byte_size,content_hash FROM message_images",
      )
    ).rows) {
      const bytes = storage.objects.get(row.storage_key)?.bytes;
      assert.ok(bytes);
      assert.equal(bytes.length, row.byte_size);
      assert.equal(
        createHash("sha256").update(bytes).digest("hex"),
        row.content_hash,
      );
    }

    // Every seeded listing carries the structured data the public pages show.
    const incomplete = (
      await rolloutPool.query(`
      SELECT p.slug FROM packages p JOIN package_versions pv ON pv.id = p.current_version_id
      WHERE cardinality(gallery_media_ids) NOT BETWEEN 1 AND 4
        OR jsonb_array_length(addons) NOT BETWEEN 1 AND 2
        OR jsonb_array_length(contents -> 'inclusions') = 0
        OR jsonb_array_length(contents -> 'exclusions') = 0
        OR venue_id IS NULL
      UNION ALL
      SELECT s.slug FROM services s JOIN service_versions sv ON sv.id = s.current_version_id
      WHERE cardinality(gallery_media_ids) NOT BETWEEN 1 AND 4
      UNION ALL
      SELECT v.slug FROM venues v JOIN venue_versions vv ON vv.id = v.current_version_id
      WHERE cardinality(gallery_media_ids) NOT BETWEEN 1 AND 4
        OR jsonb_array_length(house_rules) = 0
        OR setup_minutes IS NULL OR cleanup_minutes IS NULL
    `)
    ).rows;
    assert.deepEqual(incomplete, []);
    const rateIncluded = await rolloutPool.query(`
      SELECT count(*)::int AS count FROM package_version_services ps
      JOIN service_versions s ON s.id = ps.service_version_id AND s.organizer_id = ps.organizer_id
      WHERE s.pricing_mode = 'rate' AND ((s.rate_unit = 'hour' AND ps.included_minutes > 0) OR (s.rate_unit = 'pax' AND ps.included_pax > 0))
    `);
    assert.ok(rateIncluded.rows[0].count > 0);

    const packageCounts = await rolloutPool.query(`
      SELECT count(*)::int AS packages,
        count(*) FILTER (WHERE price > 0)::int AS priced,
        sum(cardinality(gallery_media_ids))::int AS photos,
        sum((SELECT count(*) FROM package_version_services ps WHERE ps.package_version_id = p.current_version_id AND ps.organizer_id = p.organizer_id))::int AS service_inclusions,
        sum((SELECT count(*) FROM jsonb_array_elements(contents -> 'inclusions') i
          WHERE i ->> 'type' = 'item'))::int AS item_inclusions
      FROM packages p JOIN package_versions pv ON pv.id = p.current_version_id
    `);
    assert.deepEqual(packageCounts.rows, [
      {
        packages: 36,
        priced: 36,
        photos: 108,
        service_inclusions: 87,
        item_inclusions: 72,
      },
    ]);

    assert.deepEqual(
      (
        await rolloutPool.query(
          "SELECT role, count(*)::int AS users FROM users GROUP BY role ORDER BY role",
        )
      ).rows,
      [
        { role: "admin", users: 3 },
        { role: "customer", users: 10 },
        { role: "super_admin", users: 1 },
      ],
    );
    const memberships = (
      await rolloutPool.query(`
      SELECT u.email, m.role, o.slug
      FROM organizer_memberships m
      JOIN users u ON u.id = m.user_id
      JOIN organizers o ON o.id = m.organizer_id
      ORDER BY email
    `)
    ).rows;
    assert.deepEqual(memberships, [
      {
        email: "admin1@gmail.com",
        role: "admin",
        slug: "styled-by-amac",
      },
      {
        email: "admin2@gmail.com",
        role: "admin",
        slug: "dapithapon-coastal-events",
      },
      {
        email: "admin3@gmail.com",
        role: "admin",
        slug: "luntian-studio-events",
      },
    ]);

    const { verifyPassword } = await import("../src/utils/password.js");
    const accounts = await rolloutPool.query<{ password_hash: string }>(
      "SELECT password_hash FROM users",
    );
    assert.equal(
      new Set(accounts.rows.map(({ password_hash }) => password_hash)).size,
      14,
    );

    for (const { password_hash } of accounts.rows)
      assert.equal(
        await verifyPassword(password_hash, fixtures.password),
        true,
      );

    const profileNames = await rolloutPool.query(`
      SELECT o.slug, b.information->'about'->>'name' AS name
      FROM organizers o
      JOIN business_information b ON b.organizer_id = o.id
      ORDER BY o.slug
    `);
    assert.deepEqual(profileNames.rows, [
      { slug: "dapithapon-coastal-events", name: "Dapithapon Coastal Events" },
      { slug: "luntian-studio-events", name: "Luntian Studio Events" },
      { slug: "styled-by-amac", name: "Styled by AMAC" },
    ]);

    for (const [table, versions, mediaColumn, count] of [
      ["packages", "package_versions", "thumbnail_media_id", 12],
      ["services", "service_versions", "thumbnail_media_id", 15],
      ["venues", "venue_versions", "thumbnail_media_id", 5],
      ["showcase_records", null, "cover_media_id", 4],
    ] as const) {
      const catalog = await rolloutPool.query(`
        SELECT row.organizer_id, count(*)::int AS count
        FROM ${table} row
        ${versions ? `JOIN ${versions} version ON version.id = row.current_version_id` : ""}
        JOIN media_assets asset ON asset.id = row.${mediaColumn}
          AND asset.organizer_id = row.organizer_id
        WHERE ${versions ? "version" : "row"}.published_at IS NOT NULL AND asset.storage_key IS NOT NULL
        GROUP BY row.organizer_id
      `);
      assert.deepEqual(
        catalog.rows.map((row) => row.count),
        [count, count, count],
        table,
      );
    }

    const integrity = await rolloutPool.query(`
      SELECT
        (SELECT count(*)::int FROM booking_requests) AS bookings,
        (SELECT count(*)::int FROM event_days) AS days,
        (SELECT count(*)::int FROM event_days_venue) AS venues,
        (SELECT count(*)::int FROM event_days_package) AS packages,
        (SELECT count(*)::int FROM event_days_services) AS services,
        (SELECT count(*)::int FROM booking_request_status_history) AS history,
        (SELECT count(*)::int FROM inquiry_event_briefs) AS briefs,
        (SELECT count(*)::int FROM event_days WHERE status = 'scheduled') AS scheduled,
        (SELECT count(*)::int FROM event_days_quotation_reviews) AS reviews,
        (SELECT count(*)::int FROM event_days_quotations) AS quotes,
        (SELECT count(*)::int FROM booking_quotations) AS headers,
        (SELECT count(*)::int FROM booking_quotations q JOIN booking_requests b ON b.id=q.booking_request_id
          WHERE q.status IN ('sent', 'outdated') AND q.customer_response='accepted' AND q.responded_by=b.customer_id
            AND q.responded_at IS NOT NULL AND q.withdrawn_at IS NULL) AS accepted_headers,
        (SELECT count(*)::int FROM messages) AS messages,
        (SELECT count(*)::int FROM notifications) AS notifications,
        (SELECT count(*)::int FROM booking_requests b
          JOIN conversations c ON c.booking_request_id = b.id
            AND c.organizer_id = b.organizer_id AND c.customer_id = b.customer_id) AS linked_threads,
        (SELECT count(*)::int FROM booking_requests b WHERE b.contact_name IS NULL
          OR b.phone_number IS NULL OR b.notes IS NULL
          OR NOT EXISTS (SELECT 1 FROM event_days d WHERE d.booking_request_id = b.id)) AS incomplete,
        (SELECT count(*)::int FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE ((m.sender_role = 'customer' AND m.sender_id = c.customer_id)
            OR (m.sender_role = 'admin' AND EXISTS (SELECT 1 FROM organizer_memberships a
              WHERE a.organizer_id = c.organizer_id AND a.user_id = m.sender_id))) IS NOT TRUE) AS invalid_messages,
        (SELECT count(*)::int FROM event_days_venue s JOIN event_days d ON d.id = s.event_day_id
          JOIN booking_requests b ON b.id = d.booking_request_id
          LEFT JOIN venues v ON v.id = s.venue_id AND v.organizer_id = b.organizer_id WHERE v.id IS NULL)
        + (SELECT count(*)::int FROM event_days_package s JOIN event_days d ON d.id = s.event_day_id
          JOIN booking_requests b ON b.id = d.booking_request_id
          LEFT JOIN packages p ON p.id = s.package_id AND p.organizer_id = b.organizer_id WHERE p.id IS NULL)
        + (SELECT count(*)::int FROM event_days_services s JOIN event_days d ON d.id = s.event_day_id
          JOIN booking_requests b ON b.id = d.booking_request_id
          LEFT JOIN services v ON v.id = s.service_id AND v.organizer_id = b.organizer_id WHERE v.id IS NULL) AS foreign_selections,
        (SELECT count(*)::int FROM event_days_quotations_items i
          JOIN event_days_quotations q ON q.id = i.quotation_id
          JOIN event_days d ON d.id = q.event_day_id
          JOIN booking_requests b ON b.id = d.booking_request_id
          LEFT JOIN packages p ON p.id = i.package_id AND p.organizer_id = b.organizer_id
          LEFT JOIN venues v ON v.id = i.venue_id AND v.organizer_id = b.organizer_id
          LEFT JOIN services s ON s.id = i.service_id AND s.organizer_id = b.organizer_id
          WHERE (i.item_type = 'package' AND p.id IS NULL)
             OR (i.item_type = 'venue' AND v.id IS NULL)
             OR (i.item_type = 'service' AND s.id IS NULL)) AS foreign_items,
        (SELECT count(*)::int FROM booking_request_status_history h
          LEFT JOIN booking_requests b ON b.id = h.booking_request_id
          WHERE ((h.status = 'under_review' AND h.changed_by = b.customer_id AND h.created_at = b.submitted_at)
            OR (h.status = 'cancelled' AND h.changed_by=b.customer_id) OR (h.status IN (b.status,'needs_details') AND EXISTS (SELECT 1 FROM organizer_memberships a
              WHERE a.organizer_id = b.organizer_id AND a.user_id = h.changed_by))) IS NOT TRUE) AS invalid_history,
        (SELECT count(*)::int FROM notifications n
          LEFT JOIN booking_request_status_history h ON h.id = n.source_event_id
          JOIN booking_requests b ON b.id = COALESCE(h.booking_request_id, n.source_event_id)
            AND b.organizer_id = n.organizer_id
          WHERE (n.type = 'booking_request_created' AND n.source_event_id = b.id
            AND n.payload - 'organizerId' = jsonb_build_object('bookingRequestId', b.id)
            AND EXISTS (SELECT 1 FROM organizer_memberships a
              WHERE a.organizer_id = b.organizer_id AND a.user_id = n.recipient_user_id))
            OR (n.type = 'booking_status_updated' AND h.id IS NOT NULL AND n.recipient_user_id = b.customer_id
              AND n.payload = jsonb_build_object('bookingRequestId', b.id, 'status', h.status))) AS booking_notifications,
        (SELECT count(*)::int FROM inquiry_event_briefs brief
          JOIN event_days d ON d.id = brief.event_day_id
          JOIN booking_requests b ON b.id = d.booking_request_id
          JOIN event_days_quotations q ON q.id = brief.quotation_id
          JOIN booking_quotations h ON h.id = q.booking_quotation_id
          WHERE brief.booking_request_id <> b.id OR brief.organizer_id <> b.organizer_id
            OR h.booking_request_id <> b.id OR q.event_day_id <> d.id OR h.status NOT IN ('sent', 'outdated')
            OR h.customer_response IS DISTINCT FROM 'accepted' OR h.withdrawn_at IS NOT NULL
            OR (d.status<>'scheduled' AND NOT (d.status='cancelled' AND h.status='outdated'
             AND EXISTS(SELECT 1 FROM event_day_change_requests r WHERE r.event_day_id=d.id AND r.status='approved' AND r.kind='cancel')))) AS invalid_briefs
    `);
    assert.deepEqual(integrity.rows, [
      {
        bookings: 60,
        days: 84,
        venues: 22,
        packages: 66,
        services: 180,
        history: 138,
        briefs: 27,
        scheduled: 24,
        reviews: 15,
        quotes: 66,
        headers: 48,
        accepted_headers: 27,
        messages: 600,
        notifications: 270,
        linked_threads: 60,
        incomplete: 0,
        invalid_messages: 0,
        foreign_selections: 0,
        foreign_items: 0,
        invalid_history: 0,
        booking_notifications: 105,
        invalid_briefs: 0,
      },
    ]);

    const submissions = await rolloutPool.query<{
      id: string;
      booking_id: string;
      submission_key: string;
    }>(`
      SELECT a.id, b.id AS booking_id, b.submission_key
      FROM audit_events a
      LEFT JOIN booking_requests b ON b.id = a.entity_id
        AND a.entity_type = 'booking_request'
        AND a.actor_id = b.customer_id AND a.organizer_id = b.organizer_id
        AND a.created_at = b.submitted_at
        AND a.action = 'booking_request.submitted_manual'
      WHERE a.action IN ('booking_request.submitted_manual', 'booking_request.submitted_storefront')
    `);
    assert.equal(submissions.rowCount, 60);
    assert.equal(
      new Set(submissions.rows.map((row) => row.booking_id)).size,
      60,
    );

    for (const { id, booking_id, submission_key } of submissions.rows) {
      assert.ok(booking_id);
      assert.equal(
        submission_key,
        scenarioId(`rollout:submission:${booking_id}`),
      );
      assert.equal(id, scenarioId(`rollout:submitted-audit:${booking_id}`));
    }

    const selectedQuoteItems = await rolloutPool.query(`
      SELECT count(*)::int AS mismatches FROM (
        SELECT b.event_day_id FROM inquiry_event_briefs b
          JOIN event_days_package p ON p.event_day_id = b.event_day_id
          WHERE NOT EXISTS (SELECT 1 FROM event_days_quotations_items i
            WHERE i.quotation_id = b.quotation_id AND i.package_id = p.package_id AND i.item_type = 'package')
        UNION ALL
        SELECT b.event_day_id FROM inquiry_event_briefs b
          JOIN event_days_venue v ON v.event_day_id = b.event_day_id
          WHERE NOT EXISTS (SELECT 1 FROM event_days_quotations_items i
            WHERE i.quotation_id = b.quotation_id AND i.venue_id = v.venue_id AND i.item_type = 'venue')
      ) missing
    `);
    assert.equal(selectedQuoteItems.rows[0].mismatches, 0);

    const deliveries = await rolloutPool.query(`
      SELECT q.id, count(DISTINCT m.id)::int AS messages,
        count(DISTINCT n.id)::int AS notifications, count(DISTINCT a.id)::int AS audits
      FROM booking_quotations q
      JOIN booking_requests b ON b.id = q.booking_request_id
      LEFT JOIN conversations c ON c.booking_request_id = b.id AND c.organizer_id = b.organizer_id
      LEFT JOIN messages m ON m.quotation_id = q.id AND m.conversation_id = c.id AND m.sender_id = q.created_by
      LEFT JOIN notifications n ON n.source_event_id = q.id AND n.type = 'quotation_sent'
        AND n.organizer_id = b.organizer_id AND n.recipient_user_id = b.customer_id
        AND n.payload = jsonb_build_object('bookingRequestId', b.id, 'conversationId', c.id,
          'quotationId', q.id, 'version', q.version)
      LEFT JOIN audit_events a ON a.entity_id = q.id AND a.action = 'quotation.sent'
        AND a.organizer_id = b.organizer_id AND a.actor_id = q.created_by
        AND a.entity_type = 'quotation' AND a.metadata @> jsonb_build_object(
          'bookingRequestId', b.id, 'version', q.version)
      WHERE q.status <> 'draft'
      GROUP BY q.id
    `);
    assert.equal(deliveries.rowCount, 46);

    for (const delivery of deliveries.rows) {
      assert.equal(delivery.messages, 1, `quote ${delivery.id} messages`);
      assert.equal(
        delivery.notifications,
        1,
        `quote ${delivery.id} notifications`,
      );
      assert.equal(delivery.audits, 1, `quote ${delivery.id} audits`);
    }

    const amounts = await rolloutPool.query(`
      SELECT q.id, o.slug, d.status, count(i.id)::int AS item_count,
        sum(CASE WHEN i.item_type = 'discount' THEN -1 ELSE 1 END *
          i.fixed_price_minor)::text AS total_minor,
        json_agg(json_build_object('type', i.item_type, 'fixed', i.fixed_price_minor::text,
          'hours', i.total_hours::text, 'part', i.part, 'quantity', i.quantity,
          'unitPrice', i.unit_price_minor::text) ORDER BY i.sort_order) AS items
      FROM event_days_quotations q JOIN event_days_quotations_items i ON i.quotation_id = q.id
      JOIN booking_quotations h ON h.id = q.booking_quotation_id
      JOIN event_days d ON d.id = q.event_day_id
      JOIN booking_requests b ON b.id = d.booking_request_id
      JOIN organizers o ON o.id = b.organizer_id
      WHERE h.status IN ('sent', 'outdated') AND NOT h.down_payment_required AND h.customer_response='accepted' GROUP BY q.id, o.slug, d.status
    `);
    const expectedTotals = new Map([
      ["styled-by-amac:scheduled", null],
      ["dapithapon-coastal-events:scheduled", 9_430_000n],
      ["luntian-studio-events:scheduled", 10_320_000n],
    ]);
    assert.equal(amounts.rowCount, 3);

    for (const quote of amounts.rows) {
      assert.ok(quote.item_count >= 2);
      assert.equal(quote.items[0].type, "package");
      assert.ok(
        quote.items
          .slice(1)
          .every(({ type }: { type: string }) => type === "service"),
      );
      let total = 0n;

      for (const item of quote.items) {
        const line = BigInt(item.fixed);
        assert.ok(["base", "hours", "guests"].includes(item.part));
        assert.equal(line, BigInt(item.quantity) * BigInt(item.unitPrice));
        total += item.type === "discount" ? -line : line;
      }

      assert.ok(total > 0n);
      assert.match(quote.total_minor, /^\d+(?:\.0+)?$/);
      assert.equal(BigInt(quote.total_minor.split(".")[0]), total, quote.id);
      const fixture = `${quote.slug}:${quote.status}`;
      const expected = expectedTotals.get(fixture);
      assert.ok(expectedTotals.has(fixture), fixture);

      if (expected !== null) assert.equal(total, expected, fixture);

      expectedTotals.delete(fixture);
    }

    assert.equal(expectedTotals.size, 0);

    const serviceLines = await rolloutPool.query(`
      SELECT DISTINCT q.id FROM event_days_quotations q
      JOIN event_days_package p ON p.event_day_id = q.event_day_id
      JOIN package_version_services inclusion ON inclusion.package_version_id = p.package_version_id
      JOIN event_days_services s ON s.event_day_id = q.event_day_id
        AND inclusion.service_id = s.service_id
      WHERE NOT EXISTS (SELECT 1 FROM event_days_quotations_items i
          WHERE i.quotation_id = q.id AND i.service_id = s.service_id AND i.part = 'base')
    `);
    assert.deepEqual(
      serviceLines.rows.map(({ id }) => id).sort(),
      amounts.rows.map(({ id }) => id).sort(),
    );

    const confirmedInMessages = await rolloutPool.query(`
      SELECT brief.event_day_id FROM inquiry_event_briefs brief
      JOIN event_days d ON d.id = brief.event_day_id
      JOIN conversations c ON c.booking_request_id = brief.booking_request_id
      JOIN event_days_quotations section ON section.id = brief.quotation_id
      JOIN messages delivery ON delivery.conversation_id = c.id AND delivery.quotation_id = section.booking_quotation_id
      JOIN messages agreement ON agreement.conversation_id = c.id AND agreement.sender_id = c.customer_id
        AND agreement.body = 'I agree to quotation version ' || (SELECT version FROM booking_quotations WHERE id=section.booking_quotation_id) || ' for the booking.'
        AND agreement.created_at > delivery.created_at AND agreement.created_at < brief.confirmed_at
      JOIN messages confirmation ON confirmation.conversation_id = c.id
        AND confirmation.sender_id = brief.confirmed_by AND confirmation.inquiry_milestone = 'booking_confirmed'
        AND confirmation.created_at = brief.confirmed_at
    `);
    assert.equal(confirmedInMessages.rowCount, 27);

    const pinnedSelections = await rolloutPool.query(`
      SELECT b.event_day_id FROM inquiry_event_briefs b
      JOIN event_days_package p ON p.event_day_id = b.event_day_id
      JOIN package_versions pkg ON pkg.id = p.package_version_id AND pkg.package_id = p.package_id
      JOIN venue_versions venue ON venue.id = pkg.venue_version_id AND venue.venue_id = pkg.venue_id
      WHERE pkg.version_no >= 1 AND venue.version_no >= 1
        AND NOT EXISTS (
          SELECT FROM event_days_services s
          LEFT JOIN service_versions service ON service.id = s.service_version_id
            AND service.service_id = s.service_id AND service.version_no >= 1
          WHERE s.event_day_id = b.event_day_id AND service.id IS NULL
        )
    `);
    assert.equal(pinnedSelections.rowCount, 27);

    const { rows: multiDay } = await rolloutPool.query(`
      SELECT count(*) FILTER (WHERE d.status = 'scheduled')::int AS scheduled,
        count(*) FILTER (WHERE d.status = 'requested' AND d.decision_at IS NULL)::int AS undecided,
        (SELECT h.status FROM booking_quotations h WHERE h.booking_request_id = d.booking_request_id ORDER BY version DESC LIMIT 1) AS quotation
      FROM event_days d WHERE d.status IN ('requested', 'scheduled')
      GROUP BY d.booking_request_id HAVING count(*) = 2
      ORDER BY scheduled DESC
    `);
    assert.deepEqual(multiDay, [
      ...Array.from({ length: 6 }, () => ({
        scheduled: 2,
        undecided: 0,
        quotation: "sent",
      })),
      { scheduled: 1, undecided: 1, quotation: "outdated" },
      ...Array.from({ length: 8 }, () => ({
        scheduled: 0,
        undecided: 2,
        quotation: null,
      })),
    ]);

    const snapshot = async () => {
      // Include trigger modes so a successful refresh and a failed one must
      // both leave every original protection intact.
      const rows = [
        (
          await rolloutPool.query(`
          SELECT tgrelid, tgname, tgenabled FROM pg_trigger
          WHERE NOT tgisinternal ORDER BY tgrelid, tgname
        `)
        ).rows,
      ];

      for (const table of Object.keys(expectedCounts)) {
        rows.push(
          (
            await rolloutPool.query(
              `SELECT row_to_json(t) AS row FROM ${table} t ORDER BY row_to_json(t)::text`,
            )
          ).rows,
        );
      }

      return rows;
    };

    const accountIdentity = () =>
      rolloutPool.query("SELECT id, email, role FROM users ORDER BY id");

    const firstAccounts = (await accountIdentity()).rows;

    for (const { id, email } of firstAccounts)
      assert.equal(id, scenarioId(`rollout:account:${email}`));

    // A second run of an untouched rollout succeeds without duplicates.
    const firstRun = await snapshot();
    const afterFirstWrites = storage.writes;
    await runSeed(rolloutDatabase, [], february);
    assert.deepEqual(await snapshot(), firstRun);
    assert.equal(storage.writes, afterFirstWrites);

    const { hashPassword } = await import("../src/utils/password.js");
    const editedHash = await hashPassword(
      randomBytes(24).toString("base64url"),
    );

    await rolloutPool.query(
      "UPDATE organizers SET slug = 'amac-edited' WHERE id = $1",
      [testOrganizerId],
    );
    const {
      rows: [packageToEdit],
    } = await rolloutPool.query("SELECT id FROM packages ORDER BY id LIMIT 1");
    const {
      rows: [venueToEdit],
    } = await rolloutPool.query(
      "SELECT id FROM venues WHERE organizer_id = $1",
      [testOrganizerId],
    );
    const { Kysely, PostgresDialect } = await import("kysely");
    const rolloutDb = new Kysely<import("../src/db/types.js").DB>({
      dialect: new PostgresDialect({ pool: rolloutPool }),
    });
    await revisePackageFixture(rolloutDb, packageToEdit.id, {
      description: "Edited by an organizer",
    });
    await reviseVenueFixture(rolloutDb, venueToEdit.id, {
      name: "Edited venue",
      slug: "edited-venue",
      fixed_price_pesos: 33001,
    });
    await rolloutPool.query(
      "UPDATE users SET email = 'edited@example.test', password_hash = $1 WHERE email = 'admin1@gmail.com'",
      [editedHash],
    );
    await rolloutPool.query(
      "UPDATE users SET password_hash = $1 WHERE email = 'customer1@gmail.com'",
      [editedHash],
    );
    await rolloutPool.query(
      "INSERT INTO users (email, firebase_uid) VALUES ('unrelated@example.test', 'unrelated-retry-test')",
    );
    await rolloutPool.query("UPDATE notifications SET read_at = now()");
    await rolloutPool.query(
      "UPDATE booking_requests SET notes = 'Edited booking fixture' WHERE id = (SELECT id FROM booking_requests ORDER BY id LIMIT 1)",
    );

    const captured = async () =>
      (
        await rolloutPool.query(`
        SELECT b.id,b.notes,b.status,b.customer_id,b.organizer_id,d.id AS day_id,d.status AS day_status,
          q.id AS quote_id,p.id AS payment_id,p.amount_minor,p.status AS payment_status
        FROM booking_requests b JOIN event_days d ON d.booking_request_id=b.id
        LEFT JOIN booking_quotations q ON q.booking_request_id=b.id
        LEFT JOIN booking_payments p ON p.booking_quotation_id=q.id ORDER BY b.id,d.id,q.id,p.id`)
      ).rows;

    // Fixture 6 has two requested dates. Add an independent day to the
    // same booking to catch an update scoped only by booking or organizer.
    const owner = scenarioId(`rollout:account:${fixtures.customerEmails[6]}`);
    const multiBooking = scenarioId(
      `rollout:inquiry:${testOrganizerId}:${owner}`,
    );
    const otherDay = randomUUID();
    await rolloutPool.query(
      `INSERT INTO event_days(id,booking_request_id,event_date,status)
      VALUES ($1,$2,'2035-07-15','requested')`,
      [otherDay, multiBooking],
    );

    const other = async () =>
      (
        await rolloutPool.query("SELECT * FROM event_days WHERE id=$1", [
          otherDay,
        ])
      ).rows;

    const unrelated = await other();
    const identities = await captured();

    const readState = async () =>
      (
        await rolloutPool.query(
          "SELECT id, read_at FROM notifications ORDER BY id",
        )
      ).rows;

    const reads = await readState();

    // An ordinary trigger on the same table must still run during rotation.
    // A privileged replication setting or a blanket trigger bypass breaks this.
    await rolloutPool.query(`
      CREATE TABLE seed_payment_updates (id uuid PRIMARY KEY);
      CREATE FUNCTION track_seed_payment_update() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          INSERT INTO public.seed_payment_updates VALUES (NEW.id) ON CONFLICT DO NOTHING;
          RETURN NEW;
        END $$;
      CREATE TRIGGER track_seed_payment_update AFTER UPDATE ON booking_payments
        FOR EACH ROW EXECUTE FUNCTION track_seed_payment_update();
    `);
    await runSeed(rolloutDatabase, [], march);
    assert.equal(
      (await rolloutPool.query("SELECT id FROM seed_payment_updates")).rowCount,
      expectedCounts.booking_payments,
    );
    assert.deepEqual(await captured(), identities);
    assert.deepEqual(await readState(), reads);
    assert.deepEqual(await other(), unrelated);
    assert.deepEqual(
      (
        await rolloutPool.query(
          `SELECT DISTINCT to_char(event_date,'YYYY-MM') AS month FROM event_days WHERE id<>$1 ORDER BY 1`,
          [otherDay],
        )
      ).rows.map((r) => r.month),
      ["2028-02", "2028-03", "2028-04"],
    );
    const stale = await rolloutPool.query(
      `
      SELECT 'schedule' AS issue FROM event_days d JOIN booking_requests b ON b.id=d.booking_request_id
      WHERE d.id<>$1 AND ((d.starts_at AT TIME ZONE 'Asia/Manila')::date<>d.event_date
       OR d.starts_at<b.submitted_at OR b.submitted_at<'2028-02-01T00:00:00+08:00'
       OR (d.decision_at IS NOT NULL AND d.decision_snapshot<>public.event_day_decision_scope(d.id)))
      UNION ALL SELECT 'quote' FROM event_days_quotations q JOIN event_days d ON d.id=q.event_day_id
        WHERE q.day_snapshot->>'eventDate'<>d.event_date::text
          OR (q.day_snapshot->>'startsAt')::timestamptz<>d.starts_at OR (q.day_snapshot->>'endsAt')::timestamptz<>d.ends_at
      UNION ALL SELECT 'request' FROM event_day_change_requests r JOIN event_days d ON d.id=r.event_day_id
        WHERE (r.kind='reschedule' AND r.payload->>'proposedDate'<>(d.event_date+2)::text)
          OR (r.status='pending' AND r.source_day_updated_at IS DISTINCT FROM d.updated_at)
      UNION ALL SELECT 'payment' FROM booking_payments p JOIN booking_quotations q ON q.id=p.booking_quotation_id
        WHERE p.created_at<q.responded_at OR p.created_at<'2028-02-01T00:00:00+08:00' OR p.paid_at<p.created_at
      UNION ALL SELECT 'timeline' FROM event_timeline_items i JOIN event_days d ON i.event_day_id=d.id
        WHERE i.scheduled_at<d.starts_at OR i.scheduled_at>=d.ends_at
      UNION ALL SELECT 'notification' FROM notifications n, jsonb_array_elements_text(n.payload->'dates') dt
        WHERE n.type='booking_confirmed' AND NOT EXISTS (SELECT FROM event_days d
          WHERE d.booking_request_id=(n.payload->>'bookingRequestId')::uuid AND d.event_date=dt::date)
      UNION ALL SELECT 'message' FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE m.body ~ '[0-9]{4}-[0-9]{2}-[0-9]{2}' AND NOT EXISTS
          (SELECT FROM event_days d WHERE d.booking_request_id=c.booking_request_id AND m.body LIKE '%'||d.event_date::text||'%')
      UNION ALL SELECT 'subscription' FROM organizer_subscriptions WHERE expires_at<='2028-03-15T04:00:00Z'
    `,
      [otherDay],
    );
    assert.deepEqual(stale.rows, []);
    await assert.rejects(
      rolloutPool.query(
        "UPDATE booking_payments SET paid_at=paid_at+interval '1 day' WHERE status='paid'",
      ),
      /immutable/,
    );
    const beforeRetry = await snapshot();
    await runSeed(rolloutDatabase, [], march);
    assert.deepEqual(await snapshot(), beforeRetry);
    assert.equal(storage.writes, afterFirstWrites);

    // Tomorrow's first requested date overlaps today's second date.
    const tomorrow = "2028-03-16T04:00:00Z";
    const moved = seedCalendar(new Date(tomorrow));
    assert.equal(
      moved.eventDate(6, 0),
      seedCalendar(new Date(march)).eventDate(6, 1),
    );
    await runSeed(rolloutDatabase, [], tomorrow);
    const shifted = await rolloutPool.query(
      "SELECT event_date::text AS day FROM event_days WHERE booking_request_id=$1 AND id<>$2 ORDER BY event_date",
      [multiBooking, otherDay],
    );
    assert.deepEqual(
      shifted.rows.map((row) => row.day),
      [moved.eventDate(6, 0), moved.eventDate(6, 1)],
    );
    assert.deepEqual(await other(), unrelated);
    const december = "2028-12-15T04:00:00Z";
    await rolloutPool.query("UPDATE event_days SET event_date=$1 WHERE id=$2", [
      seedCalendar(new Date(december)).eventDate(6, 0),
      otherDay,
    ]);
    const occupied = await snapshot();
    await assert.rejects(
      runSeed(rolloutDatabase, [], december),
      /requested day conflicts with the seed calendar/,
    );
    assert.deepEqual(await snapshot(), occupied);
    assert.equal(storage.writes, afterFirstWrites);

    const collision = await rolloutPool.query(
      `
      UPDATE booking_requests SET customer_id = (SELECT id FROM users WHERE email = $2)
      WHERE id = (SELECT id FROM booking_requests WHERE organizer_id = $1 AND customer_id = (SELECT id FROM users WHERE email = $3) ORDER BY id LIMIT 1)
      RETURNING id
    `,
      [testOrganizerId, fixtures.customerEmails[1], fixtures.customerEmails[0]],
    );
    assert.equal(collision.rowCount, 1);
    const withInquiryCollision = await snapshot();
    await assert.rejects(
      runSeed(rolloutDatabase),
      /Rollout inquiry identity is already in use/,
    );
    assert.deepEqual(await snapshot(), withInquiryCollision);
    assert.equal(storage.writes, afterFirstWrites);
  } finally {
    await rolloutPool.end();
    await admin.query(`DROP DATABASE "${rolloutDatabase}"`);
  }
});

test("rollout organizers stay subscribed across reruns and renewal", async (t) => {
  const target = `${database}_subscriptions`;
  await admin.query(`CREATE DATABASE "${target}"`);
  const targetPool = new Pool({ connectionString: testDatabaseUrl(target) });

  const rows = async () =>
    (
      await targetPool.query(`
      SELECT s.id, s.organizer_id, s.plan_code, s.expires_at, s.expires_at > now() AS active,
        p.id AS payment_id, p.status, p.paid_at,
        s.expires_at = ((p.paid_at AT TIME ZONE 'Asia/Manila') + interval '1 month')
          AT TIME ZONE 'Asia/Manila' AS matches_payment
      FROM organizers o
      LEFT JOIN organizer_subscriptions s ON s.organizer_id = o.id
      LEFT JOIN organizer_subscription_payments p ON p.subscription_id = s.id AND p.status='paid'
      ORDER BY o.id, p.paid_at`)
    ).rows;

  try {
    await applyMigrations(targetPool);
    await runSeed(target);
    const seeded = await rows();

    assert.equal(seeded.length, 3);

    for (const row of seeded) {
      assert.equal(row.active, true);
      assert.equal(row.status, "paid");
      assert.equal(row.matches_payment, true);
    }

    await runSeed(target);
    assert.deepEqual(await rows(), seeded);

    // Renew the first organizer through the real webhook fulfilment.
    const [first] = seeded;
    const paymentId = randomUUID();
    await targetPool.query(
      `INSERT INTO organizer_subscription_payments
         (id, subscription_id, plan_code, amount_centavos, currency, status, checkout_expires_at)
       VALUES ($1, $2, 'starter', 49950, 'PHP', 'pending', now())`,
      [paymentId, first.id],
    );
    const data = {
      reference_id: paymentId,
      business_id: "business",
      payment_id: "payment",
      payment_request_id: "request",
      type: "PAY",
      status: "SUCCEEDED",
      capture_method: "AUTOMATIC",
      currency: "PHP",
      request_amount: 499.5,
      captures: [
        {
          capture_id: "capture",
          capture_amount: 499.5,
          capture_timestamp: new Date().toISOString(),
        },
      ],
    };
    const { processXenditWebhook } =
      await import("../src/services/organizer-subscriptions/fulfill-xendit-webhook.js");
    t.mock.method(globalThis, "fetch", async () => Response.json(data));
    const payload = { event: "payment.capture", business_id: "business", data };
    await processXenditWebhook(
      new Kysely<DB>({
        dialect: new PostgresDialect({ pool: targetPool }),
      }),
      payload,
      JSON.stringify(payload),
    );

    const renewed = await targetPool.query(
      `SELECT expires_at = (($2::timestamptz AT TIME ZONE 'Asia/Manila') + interval '1 month')
         AT TIME ZONE 'Asia/Manila' AS extended
       FROM organizer_subscriptions WHERE id = $1`,
      [first.id, first.expires_at],
    );
    assert.deepEqual(renewed.rows, [{ extended: true }]);
  } finally {
    t.mock.restoreAll();
    await targetPool.end();
    await admin.query(`DROP DATABASE "${target}"`);
  }
});
