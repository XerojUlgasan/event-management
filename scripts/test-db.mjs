#!/usr/bin/env node
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { cleanEnvironment, processIdentity } from "./room.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

const name = "salikha-db-test";
// This image supplies PostGIS and the pgvector binary required by older migrations.
const image = "public.ecr.aws/supabase/postgres:17.11.0.011";
const ownerLabel = "io.salikha.test-db.owner";
const repoLabel = "io.salikha.test-db.repository";

const exec = promisify(execFile);

const usage =
  "Usage: pnpm db:test [--keep-going] test:SUITE [test:SUITE ...] | --recover";

const environment = cleanEnvironment();

async function docker(args, env = environment, timeout = 15000) {
  try {
    const { stdout } = await exec("docker", args, { env, timeout });

    return stdout.trim();
  } catch {
    throw new Error(`Docker ${args[0]} failed for ${name}.`);
  }
}

async function requireLocalDocker() {
  const host =
    (!environment.DOCKER_CONTEXT && environment.DOCKER_HOST) ||
    (await docker([
      "context",
      "inspect",
      "--format",
      "{{.Endpoints.docker.Host}}",
    ]));

  if (!host.startsWith("unix://"))
    throw new Error("db:test requires a local Docker Unix socket.");
}

function instanceId(owner) {
  return docker([
    "ps",
    "--all",
    "--quiet",
    "--no-trunc",
    "--filter",
    `name=^/${name}$`,
    ...(owner ? ["--filter", `label=${ownerLabel}=${owner}`] : []),
  ]);
}

async function stopInstance(id) {
  // Only the exact container ID is ever stopped. --rm removes its anonymous data volume.
  try {
    await docker(["stop", "--time", "5", id]);
  } catch (error) {
    if ((await instanceId()) === id) throw error;
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await instanceId()) !== id) return;

    await delay(100);
  }

  throw new Error(`Docker retained ${name}; inspect the stopped container.`);
}

async function recover(repository) {
  const id = await instanceId();

  if (!id) {
    console.log(`[db:test] No ${name} container remains.`);

    return;
  }

  const labels = JSON.parse(
    await docker(["inspect", "--format", "{{json .Config.Labels}}", id]),
  );

  if (labels?.[repoLabel] !== repository || !labels[ownerLabel])
    throw new Error("The container does not belong to this repository.");

  const owner = JSON.parse(labels[ownerLabel]);

  if (
    !Number.isInteger(owner?.pid) ||
    owner.pid <= 1 ||
    typeof owner.boot !== "string" ||
    typeof owner.started !== "string"
  )
    throw new Error("The container has an invalid recorded owner.");

  const current = await processIdentity(owner.pid);

  if (current?.boot === owner.boot && current.started === owner.started)
    throw new Error("The database test owner is still running.");

  await stopInstance(id);
  console.log(`[db:test] Recovered abandoned ${name}.`);
}

async function waitForPostgres(id, interrupted) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (interrupted()) throw new Error("Database test interrupted.");

    const health = await docker([
      "inspect",
      "--format",
      "{{.State.Health.Status}}",
      id,
    ]);

    if (health === "healthy") return;

    if (health === "unhealthy") break;

    await delay(500);
  }

  throw new Error("The disposable PostgreSQL server did not become healthy.");
}

function runSuite(suite, env, track) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      [
        "--config.verify-deps-before-run=error",
        "--filter",
        "@event-management/api",
        "run",
        suite,
      ],
      {
        cwd: root,
        detached: true,
        env,
        stdio: "inherit",
      },
    );

    track(child);
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
}

function signalSuite(child, signal) {
  if (!child?.pid) return;

  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function runTests(suites, repository, keepGoing) {
  if (await instanceId())
    throw new Error(
      `${name} is already in use. If its owner exited, run pnpm db:test --recover.`,
    );

  const identity = await processIdentity(process.pid);

  if (!identity)
    throw new Error("Cannot determine the test owner's process identity.");

  const owner = JSON.stringify(identity);
  const password = randomBytes(24).toString("hex");

  let interrupted;
  let child;
  let killTimer;

  function onSignal(signal) {
    if (interrupted) return;

    interrupted = signal;
    signalSuite(child, "SIGTERM");
    killTimer = setTimeout(() => signalSuite(child, "SIGKILL"), 5000);
    killTimer.unref();
  }

  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);

  try {
    const id = await docker(
      [
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--label",
        `${repoLabel}=${repository}`,
        "--label",
        `${ownerLabel}=${owner}`,
        "--publish",
        "127.0.0.1::5432",
        "--log-driver",
        "local",
        "--health-cmd",
        "pg_isready -h 127.0.0.1 -U postgres",
        "--health-interval",
        "500ms",
        "--health-retries",
        "60",
        "--env",
        "POSTGRES_PASSWORD",
        "--env",
        "POSTGRES_USER=postgres",
        "--tmpfs",
        "/docker-entrypoint-initdb.d",
        image,
        "postgres",
        "-c",
        "listen_addresses=*",
      ],
      { ...environment, POSTGRES_PASSWORD: password },
      180000,
    );

    await waitForPostgres(id, () => interrupted);
    const binding = await docker(["port", id, "5432/tcp"]);
    const port = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];

    if (!port)
      throw new Error("The test database is not bound to local loopback.");

    await docker([
      "exec",
      id,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;",
    ]);

    const env = {
      ...environment,
      DOTENV_CONFIG_PATH: "/dev/null",
      DB_HOST: "127.0.0.1",
      DB_PORT: port,
      DB_NAME: "postgres",
      DB_USER: "postgres",
      DB_PASSWORD: password,
      SUPABASE_DB_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
    };

    console.log(
      `[db:test] ${name} serves a disposable PostgreSQL server at 127.0.0.1:${port}.`,
    );

    const failed = [];

    for (const suite of suites) {
      if (interrupted) break;

      const code = await runSuite(suite, env, (running) => {
        child = running;
      });

      child = undefined;

      if (code !== 0) {
        if (!keepGoing) return code;

        console.error(`[db:test] ${suite} failed with exit code ${code}.`);
        failed.push(suite);
      }
    }

    if (failed.length) {
      console.error(`[db:test] Failed suites: ${failed.join(", ")}`);

      return 1;
    }

    return 0;
  } finally {
    try {
      const id = await instanceId(owner);

      if (id) {
        await stopInstance(id);
        console.log(`[db:test] Stopped ${name} and removed its test data.`);
      }
    } finally {
      clearTimeout(killTimer);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      process.off("SIGHUP", onSignal);

      if (interrupted)
        throw new Error(`Database test interrupted by ${interrupted}.`);
    }
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);

    return;
  }

  const recovery = args.length === 1 && args[0] === "--recover";
  const keepGoing = args[0] === "--keep-going";

  if (keepGoing) args = args.slice(1);

  const { scripts } = JSON.parse(
    await readFile(join(root, "apps/api/package.json")),
  );

  if (
    !recovery &&
    (!args.length ||
      !args.every(
        (arg) => arg.startsWith("test:") && Object.hasOwn(scripts, arg),
      ))
  )
    throw new Error(usage);

  await requireLocalDocker();

  const gitDir = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    {
      cwd: root,
      encoding: "utf8",
      env: environment,
    },
  ).trim();
  const repository = createHash("sha256")
    .update(await realpath(gitDir))
    .digest("hex");

  if (recovery) await recover(repository);
  else process.exitCode = await runTests(args, repository, keepGoing);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`[db:test] ${error.message}`);
  process.exitCode = 1;
});
