import { config } from "../../env.js";
import { getR2Storage } from "../../utils/r2-storage.js";
import { databaseUrl } from "../config.js";
import { seedClock } from "./context.js";

export function requireSeedConfig() {
  const dbUrl = URL.parse(databaseUrl ?? "");

  if (
    !dbUrl ||
    !["postgres:", "postgresql:"].includes(dbUrl.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(dbUrl.hostname) ||
    dbUrl.searchParams.has("host") ||
    dbUrl.searchParams.has("hostaddr")
  )
    throw new Error("Database seeding requires a loopback PostgreSQL URL");

  if (URL.parse(config.S3_API_URL?.trim() ?? "")?.protocol !== "http:")
    throw new Error(
      "Database seeding requires a local Wrangler S3 endpoint. Start pnpm r2:dev and load its local R2 settings.",
    );

  getR2Storage();
  seedClock();
}
