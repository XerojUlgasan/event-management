import "dotenv/config";
import { sql } from "kysely";
import { db } from "./client.js";
import { requireSeedConfig } from "./seed/config.js";
import { seedRollout } from "./seed/rollout.js";

try {
  if (process.argv.length > 2) throw new Error("Usage: pnpm db:seed");

  requireSeedConfig();

  const accounts = await db.transaction().execute(seedRollout);

  // The demo seed creates scheduled and paid days after the migrations ran.
  await sql`SELECT public.backfill_venue_reservations()`.execute(db);

  console.table(accounts);
} finally {
  await db.destroy();
}
