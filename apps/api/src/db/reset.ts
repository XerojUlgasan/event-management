import "dotenv/config";
import { execFileSync } from "node:child_process";
import { requireSeedConfig } from "./seed/config.js";

if (process.argv.length > 2) throw new Error("Usage: pnpm db:reset");

requireSeedConfig();

const options = { stdio: "inherit" } as const;

execFileSync(
  "pnpm",
  ["exec", "prisma", "db", "execute", "--file", "prisma/reset-realtime.sql"],
  options,
);
execFileSync("pnpm", ["exec", "prisma", "migrate", "reset", "-f"], options);
execFileSync("pnpm", ["db:seed"], options);
