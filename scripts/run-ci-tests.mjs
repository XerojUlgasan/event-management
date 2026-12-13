import { spawnSync } from "node:child_process";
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

function run(...args) {
  const result = spawnSync("pnpm", args, { cwd: root, stdio: "inherit" });

  if (result.error) throw result.error;

  if (result.signal)
    throw new Error(`Test run interrupted by ${result.signal}`);

  if (result.status !== 0)
    failed.push(args[0] === "db:test" ? "db:test" : args.join(" "));
}

// Never let the Edge suite fall back to another project's default Supabase port.
const edge = new URL(process.env.EDGE_API_URL);

if (
  edge.origin !== `http://127.0.0.1:${edge.port}` ||
  edge.pathname !== "/functions/v1/api"
)
  throw new Error("Expected the isolated room's EDGE_API_URL.");

run("--dir", "apps/api", "run", "test:edge");

for (const suite of suites(".")) run("run", suite);

for (const suite of suites("apps/web")) {
  // Playwright has its own CI step and browser installation.
  if (suite !== "test:e2e") run("--dir", "apps/web", "run", suite);
}

// The remaining API suites own disposable databases. test:auth also starts
// the Firebase Auth emulator. Never point these at the seeded room.
const databaseSuites = suites("apps/api").filter(
  (name) => name !== "test:edge",
);

run("db:test", "--keep-going", ...databaseSuites);

if (failed.length) {
  console.error(`[ci] Failed commands: ${failed.join(", ")}`);
  process.exitCode = 1;
}
