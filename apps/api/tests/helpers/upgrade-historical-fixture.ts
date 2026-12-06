import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import type { Pool } from "pg";
import { testOrganizerId } from "./test-organizer.js";

// Provision the legacy fixture owner as soon as its table exists during replay.
export async function upgradeHistoricalFixture(
  pool: Pool,
  root: URL,
  after: string,
) {
  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && e.name > after)
    .sort((a, b) => a.name.localeCompare(b.name))) {
    let migrationSql = await readFile(
      new URL(`${entry.name}/migration.sql`, root),
      "utf8",
    );

    if (entry.name === "20261130142000_organizer_ownership") {
      const membershipTable = 'CREATE TABLE "organizer_memberships"';

      assert.ok(migrationSql.includes(membershipTable));
      migrationSql = migrationSql.replace(
        membershipTable,
        `INSERT INTO organizers (id, slug, name)
           VALUES ('${testOrganizerId}', 'migration-fixture', 'Migration Fixture');
           ${membershipTable}`,
      );
    }

    await pool.query(migrationSql);
  }
}
