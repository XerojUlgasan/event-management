import "dotenv/config";
import { db } from "./client.js";
import { requireSeedConfig } from "./seed/config.js";
import { seedRollout } from "./seed/rollout.js";

try {
  if (process.argv.length > 2) throw new Error("Usage: pnpm db:seed");

  const password = requireSeedConfig();

  const accounts = await db
    .transaction()
    .execute((trx) => seedRollout(trx, password));

  console.table(accounts);
} finally {
  await db.destroy();
}
