// In before(), await createApiTestContext(); register context?.cleanup() in after().
// Use one context per process; pass { organizer: true } for the default organizer and subscription.
// Set fixture config before calling it, then import the app; use createTestSession(db, role) for cookies.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import type { UserRole } from "../../src/db/types.js";
import { hashSessionToken } from "../../src/utils/session.js";
import { setTestConfig, testDatabaseUrl } from "./set-test-config.js";
import {
  provisionTestOrganizer,
  testOrganizerId,
  testOrganizerOptions,
} from "./test-organizer.js";
import { activateOrganizerSubscription } from "./activate-organizer-subscription.js";

export async function createApiTestContext({
  organizer = false,
}: { organizer?: boolean } = {}) {
  const database = `em_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(testDatabaseUrl(process.env.DB_NAME ?? "postgres"));
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname),
    "Tests require local PostgreSQL",
  );
  const admin = new Pool({ connectionString: url.href });
  let pool: Pool | undefined;
  let db: typeof import("../../src/db/client.js").db | undefined;
  let created = false;
  let cleaned = false;

  async function cleanup() {
    if (cleaned) return;

    cleaned = true;
    const errors: unknown[] = [];

    try {
      await db?.destroy();
    } catch (error) {
      errors.push(error);
    }

    try {
      await pool?.end();
    } catch (error) {
      errors.push(error);
    }

    if (created) {
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          const active = await admin.query<{ count: number }>(
            "select count(*)::int as count from pg_stat_activity where datname = $1",
            [database],
          );

          if (active.rows[0]!.count === 0) break;

          await delay(10);
        }

        await admin.query(`drop database "${database}"`);
      } catch (error) {
        errors.push(error);
      }
    }

    try {
      await admin.end();
    } catch (error) {
      errors.push(error);
    }

    if (errors.length)
      throw new AggregateError(errors, "Test database cleanup failed");
  }

  try {
    await admin.query(`create database "${database}"`);
    created = true;
    url.pathname = database;
    pool = new Pool({
      connectionString: url.href,
      ...(organizer ? { options: testOrganizerOptions } : {}),
    });
    const migrations = new URL("../../prisma/migrations/", import.meta.url);

    for (const entry of (await readdir(migrations, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await pool.query(
        await readFile(
          new URL(`${entry.name}/migration.sql`, migrations),
          "utf8",
        ),
      );
    }

    if (organizer) {
      await provisionTestOrganizer(pool);
      await activateOrganizerSubscription(pool, testOrganizerId);
    }

    setTestConfig({ SUPABASE_DB_URL: url.href });
    ({ db } = await import("../../src/db/client.js"));

    return { database, pool, db, cleanup };
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Test setup and cleanup failed",
      );
    }

    throw error;
  }
}

export async function createTestSession(
  db: typeof import("../../src/db/client.js").db,
  role: UserRole,
  organizerId?: string,
) {
  const token = randomUUID();
  const { id } = await db
    .insertInto("users")
    .values({
      role,
      password_hash: "unused",
      email: `${randomUUID()}@example.test`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("sessions")
    .values({
      user_id: id,
      expires_at: new Date(Date.now() + 3_600_000),
      token_hash: hashSessionToken(token),
    })
    .execute();

  if (organizerId)
    await db
      .insertInto("organizer_memberships")
      .values({
        user_id: id,
        organizer_id: organizerId,
        role: "admin",
      })
      .execute();

  const organizer =
    organizerId &&
    (await db
      .selectFrom("organizers")
      .select("slug")
      .where("id", "=", organizerId)
      .executeTakeFirst());

  return {
    id,
    cookie: `em_session=${token}`,
    organizerSlug: organizer ? organizer.slug : undefined,
  };
}
