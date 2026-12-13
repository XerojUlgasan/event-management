import "dotenv/config";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Pool } from "pg";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import fixtures from "../../../scripts/salikha-fixtures.json" with { type: "json" };
import { seedAssetUpload } from "../src/db/seed/asset-upload.js";
import { startSeedStorage } from "./helpers/seed-storage.js";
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
  setTestConfig({ ...storage.env, SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ db } = await import("../src/db/client.js"));
});

after(async () => {
  await db?.destroy();
  await pool?.end();

  if (admin) {
    // Pool shutdown can resolve before PostgreSQL has finished disconnecting.
    // Wait for those connections to leave before forcibly dropping the test DB.
    if (created) {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const remaining = await admin.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname = $1",
          [database],
        );

        if (remaining.rowCount === 0) break;

        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }

    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);

    await admin.end();
  }
});

after(async () => {
  await storage?.close();
});

async function runSeed(target: string, args: string[] = []) {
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
      SEED_CLOCK: "2026-10-31T00:00:00Z",
      FIREBASE_PROJECT_ID: "",
      FIREBASE_CLIENT_EMAIL: "",
      FIREBASE_PRIVATE_KEY: "",
      GOOGLE_APPLICATION_CREDENTIALS: "",
      FIREBASE_AUTH_EMULATOR_HOST: "",
    },
  });
}

const tables = [
  "users",
  "sessions",
  "packages",
  "media_assets",
  "services",
  "venues",
  "booking_requests",
  "booking_request_status_history",
  "conversations",
  "messages",
  "event_days",
  "event_services",
  "quotations",
  "audit_events",
  "showcase_records",
] as const;

async function ids() {
  const snapshot: Record<string, string[]> = {};

  for (const table of tables) {
    const result = await pool.query<{ id: string }>(
      `SELECT id FROM ${table} ORDER BY id`,
    );
    snapshot[table] = result.rows.map((row) => row.id);
  }

  for (const table of ["packages", "services", "venues"]) {
    const result = await pool.query<{ id: string; canvas: unknown }>(
      `SELECT id, canvas FROM ${table} ORDER BY id`,
    );
    snapshot[`${table}_canvas`] = result.rows.map((row) =>
      JSON.stringify([row.id, row.canvas]),
    );
  }

  return snapshot;
}

test("venue seed streams organizer-owned photos and preserves edited listings on rerun", async () => {
  await runSeed(database);
  const { app } = await import("../src/app.js");
  const seededVenues = await db
    .selectFrom("venues")
    .selectAll()
    .orderBy("slug")
    .execute();
  assert.equal(seededVenues.length, 3);
  assert.equal(new Set(seededVenues.map((venue) => venue.location)).size, 3);
  assert.equal(new Set(seededVenues.map((venue) => venue.max_guests)).size, 3);
  const checksums = new Set<string>();

  for (const venue of seededVenues) {
    assert.equal(
      venue.id,
      scenarioId(`venue:${venue.organizer_id}:${venue.slug}`),
    );
    assert.ok(
      venue.published_at && !venue.archived_at && (venue.max_guests ?? 0) > 0,
    );

    const widgets = storedSectionsSchema
      .parse(venue.canvas)
      .flatMap((section) => section.widgets);

    assert.ok(
      widgets.some(
        (widget) => widget.type === "markdown" && widget.markdown.length > 100,
      ),
    );

    const photos = widgets.filter((widget) => widget.type === "photo");

    assert.equal(photos.length, 2);
    assert.ok(
      photos.some((photo) => photo.mediaId === venue.thumbnail_media_id),
    );

    for (const photo of photos) {
      assert.ok(photo.alt.trim());
      assert.ok(photo.mediaId);
      const media = await db
        .selectFrom("media_assets")
        .selectAll()
        .where("id", "=", photo.mediaId)
        .executeTakeFirstOrThrow();
      assert.equal(media.organizer_id, venue.organizer_id);
      assert.equal(media.source, "upload");
      assert.ok(
        media.storage_key &&
          media.storage_key.startsWith(`venues/${venue.id}/images/`),
      );
      const response = await app.request(`/v1/catalog-media/${photo.mediaId}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/jpeg");
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length, media.byte_size);
      assert.deepEqual(bytes, storage.objects.get(media.storage_key)?.bytes);
      checksums.add(createHash("sha256").update(bytes).digest("hex"));
    }
  }

  assert.equal(checksums.size, 6);

  const [venue] = seededVenues;
  const canvas = storedSectionsSchema.parse(venue.canvas);
  const thumbnailId = venue.thumbnail_media_id;
  assert.ok(thumbnailId);

  const galleryPhoto = canvas
    .flatMap((section) => section.widgets)
    .find(
      (widget) => widget.type === "photo" && widget.mediaId !== thumbnailId,
    );

  assert.ok(galleryPhoto?.type === "photo");
  const galleryId = galleryPhoto.mediaId;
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
    .selectFrom("venues")
    .selectAll()
    .where("organizer_id", "=", otherOrganizer)
    .where("slug", "=", venue.slug)
    .executeTakeFirstOrThrow();
  assert.notEqual(otherVenue.id, venue.id);
  assert.notEqual(otherVenue.thumbnail_media_id, thumbnailId);

  const editedCanvas = canvas.map((section) => ({
    ...section,
    widgets: section.widgets.filter(
      (widget) => widget.type !== "photo" || widget.mediaId !== thumbnailId,
    ),
  }));

  await pool.query("UPDATE venues SET canvas=$2 WHERE id=$1", [
    venue.id,
    JSON.stringify(editedCanvas),
  ]);
  assert.equal(
    (await app.request(`/v1/catalog-media/${thumbnailId}`)).status,
    200,
  );
  await pool.query("UPDATE venues SET published_at=NULL WHERE id=$1", [
    venue.id,
  ]);
  assert.equal(
    (await app.request(`/v1/catalog-media/${thumbnailId}`)).status,
    404,
  );
  await pool.query(
    "UPDATE venues SET name='Edited venue', slug='edited-venue', archived_at=now(), published_at=$2 WHERE id=$1",
    [venue.id, venue.published_at],
  );
  const edited = await db
    .selectFrom("venues")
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
      .selectFrom("venues")
      .selectAll()
      .where("id", "=", venue.id)
      .executeTakeFirstOrThrow(),
    edited,
  );

  await pool.query("UPDATE venues SET canvas=$2 WHERE id=$1", [
    otherVenue.id,
    JSON.stringify(canvas),
  ]);

  for (const id of [thumbnailId, galleryId]) {
    // The archived venue retains its photos. A published cross-organizer canvas cannot serve them.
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
      runSeed(rolloutDatabase, ["--legacy"]),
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

    await runSeed(rolloutDatabase);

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

    for (const [table, mediaColumn, count] of [
      ["packages", "thumbnail_media_id", 2],
      ["services", "thumbnail_media_id", 2],
      ["venues", "thumbnail_media_id", 1],
      ["showcase_records", "cover_media_id", 1],
    ] as const) {
      const catalog = await rolloutPool.query(`
        SELECT row.organizer_id, count(*)::int AS count
        FROM ${table} row
        JOIN media_assets asset ON asset.id = row.${mediaColumn}
          AND asset.organizer_id = row.organizer_id
        WHERE row.published_at IS NOT NULL AND asset.storage_key IS NOT NULL
        GROUP BY row.organizer_id
      `);
      assert.deepEqual(
        catalog.rows.map((row) => row.count),
        [count, count, count],
        table,
      );
    }

    assert.deepEqual(
      (
        await rolloutPool.query(`
      SELECT
        (SELECT count(*)::int FROM booking_requests) AS inquiries,
        (SELECT count(*)::int FROM booking_requests b JOIN conversations c
          ON c.booking_request_id = b.id AND c.organizer_id = b.organizer_id AND c.customer_id = b.customer_id) AS linked_threads,
        (SELECT count(*)::int FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE m.sender_role = 'customer' AND m.sender_id = c.customer_id
             OR m.sender_role = 'admin' AND EXISTS (SELECT 1 FROM organizer_memberships a
               WHERE a.organizer_id = c.organizer_id AND a.user_id = m.sender_id)) AS valid_messages,
        (SELECT count(*)::int FROM booking_request_status_history) AS history,
        (SELECT count(*)::int FROM quotations q JOIN booking_requests b ON b.id = q.booking_request_id
          JOIN packages p ON p.id = q.offered_package_id AND p.organizer_id = b.organizer_id
          JOIN messages m ON m.quotation_id = q.id AND m.sender_id = q.created_by
          JOIN organizer_memberships a ON a.user_id = q.created_by AND a.organizer_id = b.organizer_id) AS quotes,
        (SELECT count(*)::int FROM notifications n
          LEFT JOIN booking_request_status_history h ON h.id = n.source_event_id
          LEFT JOIN quotations q ON q.id = n.source_event_id
          JOIN booking_requests b ON b.id = COALESCE(h.booking_request_id, q.booking_request_id, n.source_event_id)
            AND b.organizer_id = n.organizer_id
          WHERE n.type = 'booking_request_created' AND EXISTS (SELECT 1 FROM organizer_memberships a
            WHERE a.organizer_id = b.organizer_id AND a.user_id = n.recipient_user_id)
            OR n.type IN ('booking_status_updated', 'quotation_sent') AND n.recipient_user_id = b.customer_id) AS notifications,
        (SELECT count(*)::int FROM booking_requests b
          WHERE b.inquiry_details #>> '{contact,name}' IS NOT NULL
            AND b.inquiry_details #>> '{contact,phoneNumber}' IS NOT NULL
            AND b.inquiry_details->>'guestCount' IS NOT NULL
            AND b.inquiry_details->>'notes' IS NOT NULL
            AND b.agreed_details = '{}'::jsonb
            AND (SELECT count(*) FROM event_days r
              WHERE r.booking_request_id = b.id AND r.status IN ('requested', 'scheduled')) = 1) AS complete_requests,
        (SELECT count(*)::int FROM event_days) AS event_days,
        (SELECT count(*)::int FROM event_days e
          JOIN booking_requests b ON b.id = e.booking_request_id
          JOIN inquiry_event_briefs brief ON brief.booking_request_id = b.id
          JOIN quotations q ON q.id = brief.quotation_id
          WHERE b.status = 'accepted' AND e.status = 'scheduled'
            AND e.id::text = q.event_scope #>> '{days,0,id}') AS scheduled_days
    `)
      ).rows,
      [
        {
          inquiries: 11,
          linked_threads: 11,
          valid_messages: 23,
          history: 17,
          quotes: 3,
          notifications: 20,
          complete_requests: 11,
          event_days: 11,
          scheduled_days: 3,
        },
      ],
    );

    const snapshot = async (includeUsers = true) => {
      const rows = [];

      for (const table of [
        ...tables,
        "organizers",
        "organizer_memberships",
        "business_information",
        "notifications",
      ]) {
        if (table === "users" && !includeUsers) continue;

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

    const beforeUpgrade = await accountIdentity();
    const linkedRows = await snapshot(false);
    const { hashPassword } = await import("../src/utils/password.js");
    const legacyHash = await hashPassword(
      randomBytes(24).toString("base64url"),
    );

    const legacyAddresses = [
      [
        "superadmin1@gmail.com",
        "super-admin@salikha.example.test",
        "super_admin",
      ],
      ["admin1@gmail.com", "amac-admin@salikha.example.test", "admin"],
      ["admin2@gmail.com", "dapithapon-admin@salikha.example.test", "admin"],
      ["admin3@gmail.com", "luntian-admin@salikha.example.test", "admin"],
      ...Array.from({ length: 10 }, (_, index) => {
        const number = index + 1;

        return [
          `customer${number}@gmail.com`,
          `customer${String(number).padStart(2, "0")}@salikha.example.test`,
          "customer",
        ];
      }),
    ];

    for (const [email, legacyEmail, role] of legacyAddresses) {
      const id = scenarioId(`rollout:account:${legacyEmail}`);
      assert.deepEqual(
        beforeUpgrade.rows.find((row) => row.email === email),
        { id, email, role },
      );
      await rolloutPool.query(
        "UPDATE users SET email = $1, password_hash = $2 WHERE id = $3",
        [legacyEmail, legacyHash, id],
      );
    }

    await rolloutPool.query(
      "INSERT INTO users (email, firebase_uid) VALUES (' CUSTOMER10@GMAIL.COM ', 'legacy-upgrade-collision')",
    );
    const withCollision = await snapshot();
    const afterFirstWrites = storage.writes;
    await assert.rejects(
      runSeed(rolloutDatabase),
      /duplicate key value violates unique constraint/,
    );
    assert.deepEqual(await snapshot(), withCollision);
    assert.equal(storage.writes, afterFirstWrites);
    await rolloutPool.query(
      "DELETE FROM users WHERE firebase_uid = 'legacy-upgrade-collision'",
    );

    await runSeed(rolloutDatabase);
    assert.deepEqual((await accountIdentity()).rows, beforeUpgrade.rows);
    assert.deepEqual(await snapshot(false), linkedRows);
    assert.equal(storage.writes, afterFirstWrites);

    for (const { password_hash } of (
      await rolloutPool.query<{ password_hash: string }>(
        "SELECT password_hash FROM users",
      )
    ).rows) {
      assert.equal(
        await verifyPassword(password_hash, fixtures.password),
        true,
      );
    }

    await rolloutPool.query(
      "UPDATE organizers SET slug = 'amac-edited' WHERE id = $1",
      [testOrganizerId],
    );
    await rolloutPool.query(
      "UPDATE packages SET description = 'Edited by an organizer'",
    );
    await rolloutPool.query(
      "UPDATE users SET email = 'edited@example.test', password_hash = $1 WHERE email = 'admin1@gmail.com'",
      [legacyHash],
    );
    await rolloutPool.query(
      "UPDATE users SET password_hash = $1 WHERE email = 'customer1@gmail.com'",
      [legacyHash],
    );
    await rolloutPool.query(
      "INSERT INTO users (email, firebase_uid) VALUES ('unrelated@example.test', 'unrelated-retry-test')",
    );
    await rolloutPool.query("UPDATE notifications SET read_at = now()");

    const beforeRetry = await snapshot();
    await runSeed(rolloutDatabase);
    assert.deepEqual(await snapshot(), beforeRetry);
    assert.equal(storage.writes, afterFirstWrites);
  } finally {
    await rolloutPool.end();
    await admin.query(`DROP DATABASE "${rolloutDatabase}" WITH (FORCE)`);
  }
});
