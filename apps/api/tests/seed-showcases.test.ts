import "dotenv/config";
import { startSeedStorage } from "./helpers/seed-storage.js";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { replaceShowcaseGalleryData } from "../src/data/showcase-records/replace-showcase-gallery.js";
import { seedSampleShowcases } from "../src/db/seed-showcases.js";
import { scenarioId } from "../src/db/seed/context.js";
import { showcaseDto } from "../src/services/showcase/showcase-dto.js";
import { hashPassword } from "../src/utils/password.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";
import { testOrganizerId } from "./helpers/test-organizer.js";

const fixtures = [
  {
    key: "b5f66ec3-856c-5cec-cf03-49f8e3a37262",
    photos: [
      "garden-ceremony",
      "garden-bouquet",
      "garden-reception",
      "garden-place-settings",
    ],
  },
  {
    key: "b5f66ec3-856c-5cec-cf03-49f8e3a37263",
    photos: [
      "studio-audience",
      "studio-stage",
      "studio-notes",
      "studio-discussion",
    ],
  },
  {
    key: "b5f66ec3-856c-5cec-cf03-49f8e3a37264",
    photos: [
      "anniversary-long-table",
      "anniversary-dining-room",
      "anniversary-place-card",
      "anniversary-first-course",
    ],
  },
].map(({ key, photos }) => ({
  photos,
  id: scenarioId(`rollout:showcase:${testOrganizerId}:${key}`),
}));

test("showcase seed uploads ordered photos and preserves an edited fixture", async (t) => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(
      process.env.DB_HOST ?? "localhost",
    ),
    "Tests require local PostgreSQL",
  );
  const storage = await startSeedStorage();
  t.after(() => storage.close());
  const suffix = randomUUID().replaceAll("-", "");
  const database = `em_showcase_seed_${suffix}`;

  const connection = {
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  const admin = new Pool({ ...connection, database: process.env.DB_NAME });
  let databaseCreated = false;
  let seedDb: typeof import("../src/db/client.js").db | undefined;
  t.after(async () => {
    try {
      await seedDb?.destroy();

      if (databaseCreated)
        await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  await admin.query(`CREATE DATABASE "${database}"`);
  databaseCreated = true;

  const target = new Pool({ ...connection, database });

  try {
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
  } finally {
    await target.end();
  }

  setTestConfig({ ...storage.env, SUPABASE_DB_URL: testDatabaseUrl(database) });
  const { db } = await import("../src/db/client.js");
  seedDb = db;
  const { app } = await import("../src/app.js");

  const email = "showcase-admin@example.test";
  const password = randomBytes(24).toString("base64url");
  const adminUser = await db
    .insertInto("users")
    .values({
      email,
      display_name: "Showcase Test Administrator",
      role: "admin",
      password_hash: await hashPassword(password),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("organizers")
    .values({
      id: testOrganizerId,
      slug: "showcase-test",
      name: "Showcase Test Organizer",
      published_at: new Date(),
    })
    .execute();
  await db
    .insertInto("organizer_memberships")
    .values({
      organizer_id: testOrganizerId,
      user_id: adminUser.id,
      role: "admin",
    })
    .execute();

  const seed = async () =>
    db.transaction().execute(async (trx) => {
      let count = 0;

      for (const sampleIndex of fixtures.keys())
        count += await seedSampleShowcases(trx, {
          organizerId: testOrganizerId,
          sampleIndex,
          adminId: adminUser.id,
        });

      return count;
    });

  const counts = await Promise.all([seed(), seed()]);
  assert.deepEqual(
    counts.sort((a, b) => a - b),
    [0, fixtures.length],
  );

  const login = await app.request("/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const response = await app.request("/v1/showcase-records");
  assert.equal(response.status, 200);
  const { showcases } = await response.json();
  assert.deepEqual(
    showcases.map(({ id }: { id: string }) => id),
    fixtures.map(({ id }) => id),
  );

  for (const fixture of fixtures) {
    const record = await showcaseDto(db, { id: fixture.id });
    assert.ok(record);
    assert.ok(record.publishedAt);

    const urls = [record.coverUrl, ...record.media.map(({ url }) => url)];

    assert.equal(urls.length, fixture.photos.length);
    assert.equal(new Set(urls).size, urls.length);

    for (const [index, file] of fixture.photos.entries()) {
      const url = urls[index]!;
      assert.match(url, /^\/v1\/showcase-media\/[^/]+$/);

      const photo = await app.request(url);
      assert.equal(photo.status, 200);
      assert.equal(photo.headers.get("content-type"), "image/jpeg");
      const expected = await readFile(
        new URL(`../src/db/seed/assets/showcases/${file}.jpg`, import.meta.url),
      );
      assert.deepEqual(Buffer.from(await photo.arrayBuffer()), expected);
    }
  }

  const original = await showcaseDto(db, { id: fixtures[0]!.id });
  assert.ok(original);

  const reversed = original.media.map(({ id }) => id).reverse();

  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("showcase_records")
      .set({
        title: "Admin's edited title",
        description: "Admin's edited story",
        cover_media_id: reversed[0]!,
        published_at: null,
      })
      .where("id", "=", original.id)
      .executeTakeFirstOrThrow();
    await replaceShowcaseGalleryData(trx, original.id, reversed);
  });

  const edited = await showcaseDto(db, { id: original.id });
  assert.ok(edited);
  assert.equal(edited.title, "Admin's edited title");
  assert.equal((await app.request(edited.coverUrl)).status, 404);
  assert.equal(
    (await app.request(edited.coverUrl, { headers: { cookie } })).status,
    200,
  );

  // Model an existing admin record that already uses one of the fixture slugs.
  const existing = await showcaseDto(db, { id: fixtures.at(-1)!.id });
  assert.ok(existing);
  const manualId = randomUUID();
  await db.transaction().execute(async (trx) => {
    await replaceShowcaseGalleryData(trx, existing.id, []);
    await trx
      .updateTable("showcase_records")
      .set({ id: manualId })
      .where("id", "=", existing.id)
      .execute();
  });
  const manual = await showcaseDto(db, { id: manualId });
  assert.ok(manual);

  const mediaBefore = await db
    .selectFrom("media_assets")
    .selectAll()
    .orderBy("id")
    .execute();
  assert.equal(
    mediaBefore.length,
    fixtures.reduce((count, { photos }) => count + photos.length, 0),
  );
  assert.equal(await seed(), 0);
  assert.deepEqual(await showcaseDto(db, { id: original.id }), edited);
  assert.deepEqual(await showcaseDto(db, { id: manualId }), manual);
  assert.deepEqual(
    await db.selectFrom("media_assets").selectAll().orderBy("id").execute(),
    mediaBefore,
  );
});
