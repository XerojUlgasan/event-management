import "dotenv/config";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Pool } from "pg";
import { seedAssetUpload } from "../src/db/seed/asset-upload.js";
import { startSeedStorage } from "./helpers/seed-storage.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_seed_test_${randomUUID().replaceAll("-", "")}`;

const workspaceDirectory = fileURLToPath(new URL("../../../", import.meta.url));

let admin: Pool;
let pool: Pool;
let created = false;
let storage: Awaited<ReturnType<typeof startSeedStorage>>;
let app: typeof import("../src/app.js").app;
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
  pool = new Pool({ ...connection, database });
  await applyMigrations(pool);
  storage = await startSeedStorage();
  setTestConfig({ ...storage.env, SUPABASE_DB_URL: testDatabaseUrl(database) });
  ({ app } = await import("../src/app.js"));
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

async function runSeed() {
  await promisify(execFile)("pnpm", ["db:seed"], {
    cwd: workspaceDirectory,
    env: {
      ...process.env,
      SUPABASE_DB_URL: testDatabaseUrl(database),
      NODE_ENV: "test",
      S3_API_URL: "",
      R2_ACCESS_KEY_ID: "",
      R2_SECRET_ACCESS_KEY: "",
      R2_BUCKET_NAME: "",
    },
  });
}

const seededTables = [
  "users",
  "organizers",
  "organizer_memberships",
  "business_information",
  "ai_agent_settings",
  "packages",
  "services",
  "showcase_records",
  "media_assets",
  "booking_requests",
  "conversations",
  "messages",
  "sessions",
] as const;

async function snapshot() {
  const result: Record<string, { organizer_id?: string | null }[]> = {};

  for (const table of seededTables) {
    const rows = await pool.query(
      `SELECT to_jsonb(t) AS data FROM ${table} t ORDER BY to_jsonb(t)`,
    );

    result[table] = rows.rows.map((row) => row.data);
  }

  return result;
}

test("db:seed fills both organizer workspaces and preserves edits on rerun", async () => {
  const before = await snapshot();
  await runSeed();

  for (const [slug, name] of [
    ["amac", "Styled by AMAC"],
    ["luna", "Luna Events Studio"],
  ]) {
    const response = await app.request("/v1/organizer", {
      headers: { "X-Organizer-Slug": slug },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { slug, name });
  }

  const fixtures = await pool.query(`
    SELECT o.slug,
      (SELECT count(*)::int FROM organizer_memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organizer_id = o.id AND m.role = 'admin'
          AND u.role = 'customer' AND u.email = 'admin@' || o.slug || '.gather.test') AS admins,
      (SELECT count(*)::int FROM packages WHERE organizer_id = o.id AND published_at IS NOT NULL) AS packages,
      (SELECT count(*)::int FROM services WHERE organizer_id = o.id AND published_at IS NOT NULL) AS services,
      (SELECT count(*)::int FROM showcase_records WHERE organizer_id = o.id AND published_at IS NOT NULL) AS showcases,
      (SELECT count(*)::int FROM media_assets WHERE organizer_id = o.id AND gallery_position IS NOT NULL) AS gallery,
      (SELECT count(*)::int FROM business_information WHERE organizer_id = o.id) AS profiles,
      (SELECT count(*)::int FROM ai_agent_settings WHERE organizer_id = o.id) AS agents
    FROM organizers o ORDER BY o.slug`);
  const expected = {
    admins: 1,
    packages: 1,
    services: 1,
    showcases: 1,
    gallery: 2,
    profiles: 1,
    agents: 1,
  };

  assert.deepEqual(fixtures.rows, [
    { slug: "amac", ...expected },
    { slug: "luna", ...expected },
  ]);
  assert.deepEqual(
    (await pool.query("SELECT email FROM users ORDER BY email")).rows,
    [
      { email: "admin@amac.gather.test" },
      { email: "admin@luna.gather.test" },
      { email: "customer@gather.test" },
    ],
  );

  const after = await snapshot();

  for (const table of [
    "booking_requests",
    "conversations",
    "messages",
    "sessions",
  ]) {
    assert.deepEqual(after[table], before[table], table);
  }

  for (const table of [
    "packages",
    "services",
    "showcase_records",
    "media_assets",
    "business_information",
    "ai_agent_settings",
  ]) {
    const beforeGlobal = before[table].filter(
      (row) => row.organizer_id === null,
    );

    const afterGlobal = after[table].filter((row) => row.organizer_id === null);

    assert.deepEqual(afterGlobal, beforeGlobal, table);
  }

  await pool.query(
    "UPDATE organizers SET name = 'Edited AMAC' WHERE slug = 'amac'",
  );
  const edited = await snapshot();
  await runSeed();
  assert.deepEqual(await snapshot(), edited);
});

test("seed uploads recover identical objects left by rollback and preserve conflicting bytes", async () => {
  const file = "packages/garden-wedding-aisle.jpg";
  const input = { file, id: randomUUID(), createdBy: null };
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
