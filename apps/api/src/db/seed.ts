import "dotenv/config";
import { hashPassword } from "../utils/password.js";
import { db } from "./client.js";
import { databaseUrl } from "./config.js";
import { isLocalSeedTarget, LOCAL_PASSWORD } from "./seed/context.js";
import { seedOrganizers } from "./seed/organizers.js";

try {
  if (!databaseUrl || !isLocalSeedTarget(new URL(databaseUrl)))
    throw new Error("Run db:seed against a local development database.");

  const passwordHash = await hashPassword(LOCAL_PASSWORD);

  await db.transaction().execute((trx) => seedOrganizers(trx, passwordHash));
  console.log("Seeded local organizer demo fixtures for AMAC and Luna.");
} finally {
  await db.destroy();
}
