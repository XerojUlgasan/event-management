import assert from "node:assert/strict";
import test from "node:test";
import { sql } from "kysely";
import { findOrganizer } from "../src/data/organizers/organizer-access.js";
import {
  createOrganizerDatabase,
  withGlobalDatabase,
  withOrganizerDatabase,
} from "../src/db/organizer-database.js";
import type { Kysely } from "kysely";
import type { DB } from "../src/db/types.js";

test("rejects known transaction-pool connection settings", () => {
  assert.throws(
    () => createOrganizerDatabase({ port: 6543 }),
    /session-pooled/,
  );

  for (const suffix of [
    ":6543/postgres",
    "/postgres?pool_mode=transaction",
    "/postgres?pgbouncer=true",
  ]) {
    assert.throws(
      () =>
        createOrganizerDatabase({
          connectionString: `postgresql://localhost${suffix}`,
        }),
      /session-pooled/,
    );
  }
});

const databaseUrl = process.env.GATHER_TEST_DB_URL;

test(
  "a single reused PostgreSQL connection switches scopes safely",
  { skip: !databaseUrl },
  async () => {
    const url = new URL(databaseUrl!);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));

    const database = createOrganizerDatabase({
      connectionString: databaseUrl,
      max: 1,
    });
    async function read(db: Kysely<DB>) {
      const {
        rows: [connection],
      } = await sql<{ pid: number; role: string; organizer_id: string | null }>`
      select pg_backend_pid() as pid, current_user as role,
        nullif(current_setting('gather.organizer_id', true), '') as organizer_id
    `.execute(db);
      const packages = await db
        .selectFrom("packages")
        .select(["id", "organizer_id"])
        .where("slug", "=", "signature-celebration")
        .execute();

      return { connection: connection!, packages };
    }

    try {
      const global = await read(database);
      const amac = await findOrganizer(database, "amac");
      const luna = await findOrganizer(database, "luna");
      assert.ok(amac && luna);
      assert.notEqual(global.connection.role, "gather_tenant_runtime");

      const scopes = [amac.id, luna.id, null, amac.id, null, luna.id];
      await Promise.all(
        scopes.map((organizerId) =>
          withOrganizerDatabase(database, organizerId, async (scoped) => {
            const nestedGlobal = await withGlobalDatabase(() => read(scoped));

            const observed = await scoped.transaction().execute(read);
            assert.equal(observed.connection.pid, global.connection.pid);
            assert.equal(nestedGlobal.connection.role, global.connection.role);
            assert.equal(nestedGlobal.connection.organizer_id, null);
            assert.equal(observed.connection.role, "gather_tenant_runtime");
            assert.equal(observed.connection.organizer_id, organizerId);
            assert.deepEqual(
              observed.packages
                .filter((row) => row.organizer_id !== null)
                .map((row) => row.organizer_id),
              organizerId ? [organizerId] : [],
            );
          }),
        ),
      );
      assert.deepEqual(await read(database), global);
    } finally {
      await database.destroy();
    }
  },
);
