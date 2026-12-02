import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import { databaseUrl } from "./config.js";
import type { DB } from "./types.js";

// Pin existing single-storefront writes to the organizer created by the migration.
const initialOrganizerId = "00000000-0000-4000-8000-000000000001";
const pool = new Pool({
  connectionString: databaseUrl,
  options: `-c clemora.organizer_id=${initialOrganizerId}`,
});

// pg evicts disconnected idle clients before emitting this event.
pool.on("error", () => {
  console.error("An idle database connection was lost.");
});

export const db = new Kysely<DB>({
  dialect: new PostgresDialect({ pool }),
});
