import "dotenv/config";
import { db } from "./client.js";
import { requireSeedConfig } from "./seed/config.js";
import { seedRollout } from "./seed/rollout.js";

try {
  if (process.argv.length > 2) throw new Error("Usage: pnpm db:seed");

  requireSeedConfig();

  const accounts = await db.transaction().execute(seedRollout);

  console.table(accounts);
} finally {
  await db.destroy();
}
