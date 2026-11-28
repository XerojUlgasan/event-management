import "dotenv/config";
import { config } from "../env.js";
import { hashPassword } from "../utils/password.js";
import { databaseUrl } from "./config.js";
import { db } from "./client.js";
import { isLocalSeedTarget } from "./seed/context.js";
import { seedOrganizers } from "./seed/organizers.js";

if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required");

const url = new URL(databaseUrl);

const password = config.GATHER_DEMO_PASSWORD;

if (
  !process.argv.includes("--isolated-local") ||
  !isLocalSeedTarget(url) ||
  !url.port ||
  ["5432", "54322", "6543"].includes(url.port)
)
  throw new Error(
    "Use --isolated-local with a dedicated loopback PostgreSQL port",
  );

if (!password || password.length < 12) {
  throw new Error(
    "Set GATHER_DEMO_PASSWORD to a synthetic password of at least 12 characters",
  );
}

try {
  const passwordHash = await hashPassword(password);
  await db.transaction().execute((trx) => seedOrganizers(trx, passwordHash));
  console.log("Seeded local organizer demo fixtures for AMAC and Luna.");
} finally {
  await db.destroy();
}
