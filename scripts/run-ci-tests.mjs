import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

const failed = [];

function suites(dir) {
  const { scripts } = JSON.parse(
    readFileSync(join(root, dir, "package.json"), "utf8"),
  );

  return Object.keys(scripts).filter((name) => name.startsWith("test:"));
}

async function run(...args) {
  // CI already installed dependencies. Parallel runners must never relink them.
  const child = spawn(
    "pnpm",
    ["--config.verify-deps-before-run=error", ...args],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  const [code, signal] = await once(child, "close");

  if (signal) throw new Error(`Test run interrupted by ${signal}`);

  if (code !== 0)
    failed.push(args[0] === "db:test" ? "db:test" : args.join(" "));
}

async function runProjectTests() {
  await run("--dir", "apps/api", "run", "test:edge");

  for (const suite of suites(".")) await run("run", suite);

  for (const suite of suites("apps/web")) {
    // Playwright has its own CI step and browser installation.
    if (suite !== "test:e2e") await run("--dir", "apps/web", "run", suite);
  }
}

// Never let the Edge suite fall back to another project's default Supabase port.
const edge = new URL(process.env.EDGE_API_URL);

if (
  edge.origin !== `http://127.0.0.1:${edge.port}` ||
  edge.pathname !== "/functions/v1/api"
)
  throw new Error("Expected the isolated room's EDGE_API_URL.");

// The API suites run sequentially on their own disposable PostgreSQL server.
// They can overlap the project tests, which use the seeded room or local fixtures.
const databaseSuites = suites("apps/api").filter(
  (name) => name !== "test:edge",
);

// Let both groups finish cleanup even if a command cannot start or is killed.
const results = await Promise.allSettled([
  runProjectTests(),
  run("db:test", "--keep-going", ...databaseSuites),
]);

for (const result of results) {
  if (result.status === "rejected") throw result.reason;
}

if (failed.length) {
  console.error(`[ci] Failed commands: ${failed.join(", ")}`);
  process.exitCode = 1;
}
