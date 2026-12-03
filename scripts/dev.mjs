#!/usr/bin/env node
import { fork, spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);

const root = fileURLToPath(new URL("../", import.meta.url));

const edgeOnly = process.argv.includes("--edge-only");

const isWindows = process.platform === "win32";

const exec = isWindows ? "" : "exec ";

const localR2 = process.platform === "linux";

const stackCommand = [
  "node scripts/dev-supabase.mjs",
  "pnpm build:edge",
  [
    `${exec}concurrently --names edge,web,jobs${localR2 ? ",r2" : ""} --prefix-colors blue,green,magenta${localR2 ? ",cyan" : ""}`,
    '"node scripts/dev-edge.mjs"',
    '"cross-env PUBLIC_API_URL=/v1 API_PROXY_TARGET=http://127.0.0.1:54321 ASTRO_DEV_BACKGROUND=0 pnpm dev:web"',
    '"node scripts/dev-background-jobs.mjs"',
    ...(localR2 ? ['"pnpm r2:dev"'] : []),
  ].join(" "),
].join(" && ");

function launch() {
  const supervisor = fork(script, process.argv.slice(2), {
    detached: !isWindows,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
  });

  function stop() {
    if (supervisor.connected) supervisor.disconnect();
  }

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  if (!isWindows) process.on("SIGHUP", stop);

  supervisor.once("error", (error) => {
    console.error(`[dev] Could not start the dev supervisor: ${error.message}`);
  });
  supervisor.once("close", (code) => {
    process.exitCode = code ?? 1;
  });
}

function supervise() {
  // The gateway uses TCP. Keep the UDP lock in the process that owns the
  // detached command tree so the lock survives until that tree shuts down.
  const lock = createSocket("udp4");
  let child;
  let stopping = false;

  function finish(code) {
    process.exitCode = code;
    lock.close();

    if (process.connected) process.disconnect();
  }

  function stop() {
    if (stopping) return;

    stopping = true;

    if (!child?.pid) {
      finish(0);

      return;
    }

    // Include pnpm's shell and CLI children in the shutdown.
    if (isWindows) {
      child.kill("SIGTERM");

      return;
    }

    try {
      process.kill(-process.pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }

  // Node emits disconnect even if the launcher was killed without cleanup.
  process.once("disconnect", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  if (!isWindows) process.on("SIGHUP", stop);

  lock.once("error", (error) => {
    if (stopping) return;

    console.error(
      error.code === "EADDRINUSE"
        ? "[dev] Clemora Edge is already managed by another dev session. Stop that session before starting a new one."
        : `[dev] Could not claim the local Edge runtime: ${error.message}`,
    );
    stopping = true;
    finish(1);
  });

  lock.bind({ address: "127.0.0.1", port: 54321, exclusive: true }, () => {
    child = spawn(
      edgeOnly ? `${exec}node scripts/dev-edge.mjs --once` : stackCommand,
      { cwd: root, shell: true, stdio: "inherit" },
    );
    child.once("error", (error) => {
      console.error(`[dev] Could not start the dev command: ${error.message}`);
    });
    child.once("close", (code) => {
      const exitCode = stopping ? 0 : (code ?? 1);
      stopping = true;
      finish(exitCode);
    });
  });
}

if (process.connected) supervise();
else launch();
