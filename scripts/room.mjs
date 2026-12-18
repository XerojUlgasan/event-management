#!/usr/bin/env node
/** Isolated, persistent local test rooms. Runtime state and secrets stay in .room/.state. */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { once } from "node:events";
import { createServer } from "node:net";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  ftruncateSync,
  openSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import fixtures from "./salikha-fixtures.json" with { type: "json" };
import { createRelay, s3Path, supabaseGateway } from "./local-r2-relay.mjs";

const runner = fileURLToPath(import.meta.url);

const blockSize = 16;
const firstPort = 20000;
const logBytes = 4 * 1024 * 1024;
const projectLabel = "com.supabase.cli.project";

const requiredR2Settings = [
  "S3_API_URL",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
];

const r2OverrideNames = [...requiredR2Settings, "R2_OBJECT_PREFIX"];

const overrideNames = new Set([
  "AI_GATEWAY_API_KEY",
  "TEXT_MODEL",
  "VISION_MODEL",
  "DECISION_MODEL",
  "EMBEDDING_MODEL",
  ...r2OverrideNames,
]);

function validateOverrides(overrides, roomName) {
  for (const name of Object.keys(overrides)) {
    if (!overrideNames.has(name))
      throw new Error(`Unsupported room override: ${name}.`);
  }

  for (const name of requiredR2Settings) {
    if (!overrides[name]?.trim())
      throw new Error(
        `Missing R2 room override: ${name}. Set local Wrangler values in .room/.state/${roomName}/overrides.env.`,
      );
  }

  if (URL.parse(overrides.S3_API_URL.trim())?.protocol !== "http:")
    throw new Error("Room seeding requires a local Wrangler S3 endpoint.");

  const prefix = overrides.R2_OBJECT_PREFIX?.trim() ?? "";

  if (
    !prefix.startsWith(`test-rooms/${roomName}/`) ||
    !/^[\w-]+(?:\/[\w-]+)*$/.test(prefix)
  )
    throw new Error(
      "R2 room overrides require R2_OBJECT_PREFIX=test-rooms/<room>/<unique-id>.",
    );
}

export function validateName(name) {
  if (
    typeof name !== "string" ||
    name.length > 24 ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)?$/.test(name)
  ) {
    throw new Error(
      "Room names must be one or two lowercase words, at most 24 characters (for example test or chat-fix).",
    );
  }

  return name;
}

export function roomPlan(primary, name, slot) {
  validateName(name);

  if (
    !Number.isInteger(slot) ||
    slot < 0 ||
    firstPort + slot * blockSize + blockSize > 64000
  )
    throw new Error("Invalid room port allocation.");

  const base = firstPort + slot * blockSize;
  const ip = `127.77.${Math.floor(slot / 250)}.${(slot % 250) + 1}`;
  const hash = createHash("sha256").update(primary).digest("hex").slice(0, 10);

  const ports = Object.fromEntries(
    [
      "api",
      "web",
      "supabase",
      "db",
      "shadow",
      "studio",
      "mail",
      "smtp",
      "pop3",
      "analytics",
      "inspector",
      "pooler",
    ].map((name, index) => [name, base + index]),
  );

  return {
    version: 1,
    name,
    primary,
    slot,
    base,
    ip,
    ports,
    path: join(primary, ".room", name),
    stateDir: join(primary, ".room", ".state", name),
    project: `room-${hash}-${name}`,
    webUrl: `http://${ip}:${ports.web}`,
    apiUrl: `http://${ip}:${ports.api}/v1`,
  };
}

/** Deliberately allowlist OS settings: inherited app, Firebase, Node and DB secrets never enter a room. */
export function cleanEnvironment(source = process.env) {
  const result = {};

  for (const name of [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "PNPM_HOME",
    "COREPACK_HOME",
    "XDG_CACHE_HOME",
    "XDG_CONFIG_HOME",
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
    "DOCKER_CONFIG",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ]) {
    if (source[name] !== undefined) result[name] = source[name];
  }

  return {
    ...result,
    CI: source.CI ?? "",
    HUSKY: "0",
    ASTRO_DEV_BACKGROUND: "0",
    NO_COLOR: "1",
  };
}

export function runtimeEnvironment(
  plan,
  defaults,
  overrides,
  status,
  os = process.env,
) {
  validateOverrides(overrides, plan.name);

  const db = new URL(status.DB_URL);
  const api = new URL(status.API_URL);

  if (
    !["localhost", "127.0.0.1"].includes(db.hostname) ||
    Number(db.port) !== plan.ports.db ||
    db.pathname !== "/postgres" ||
    db.username !== "postgres"
  )
    throw new Error("Supabase reported a database outside this room.");

  if (
    !["localhost", "127.0.0.1"].includes(api.hostname) ||
    Number(api.port) !== plan.ports.supabase ||
    api.protocol !== "http:"
  )
    throw new Error("Supabase reported an API outside this room.");

  if (!db.password)
    throw new Error("Supabase did not report local database credentials.");

  const values = {};

  for (const name of [
    "SESSION_TTL_DAYS",
    "TEXT_MODEL",
    "VISION_MODEL",
    "DECISION_MODEL",
    "EMBEDDING_MODEL",
  ]) {
    if (defaults[name] !== undefined) values[name] = defaults[name];
  }

  return {
    ...cleanEnvironment(os),
    ...values,
    ...overrides,
    SUPABASE_DB_URL: `postgresql://postgres:${db.password}@127.0.0.1:${plan.ports.db}/postgres`,
    // Older room revisions and integration fixtures still read the split settings.
    DB_HOST: "127.0.0.1",
    DB_PORT: String(plan.ports.db),
    DB_NAME: "postgres",
    DB_USER: "postgres",
    DB_PASSWORD: decodeURIComponent(db.password),
    API_PORT: String(plan.ports.api),
    WEB_ORIGIN: plan.webUrl,
    PUBLIC_API_URL: plan.apiUrl,
    API_PROXY_TARGET: "",
    NODE_ENV: "development",
    FIREBASE_PROJECT_ID: "",
    FIREBASE_CLIENT_EMAIL: "",
    FIREBASE_PRIVATE_KEY: "",
    GOOGLE_APPLICATION_CREDENTIALS: "",
    FIREBASE_AUTH_EMULATOR_HOST: "",
    GOOGLE_CLOUD_PROJECT: "",
    GCLOUD_PROJECT: "",
    PUBLIC_FIREBASE_API_KEY: "",
    PUBLIC_FIREBASE_AUTH_DOMAIN: "",
    PUBLIC_FIREBASE_PROJECT_ID: "",
    PUBLIC_FIREBASE_STORAGE_BUCKET: "",
    PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "",
    PUBLIC_FIREBASE_APP_ID: "",
    DOTENV_CONFIG_PATH: join(plan.stateDir, "runtime.env"),
    DOTENV_CONFIG_OVERRIDE: "false",
    DOTENV_CONFIG_QUIET: "true",
    ASTRO_DEV_BACKGROUND: "0",
  };
}

export function supabaseConfig(source, plan, edge = false) {
  const edits = {
    "": { project_id: JSON.stringify(plan.project) },
    api: { port: plan.ports.supabase },
    db: { port: plan.ports.db, shadow_port: plan.ports.shadow },
    "db.pooler": { port: plan.ports.pooler },
    "db.migrations": { enabled: false },
    "db.seed": { enabled: false, sql_paths: "[]" },
    realtime: { enabled: edge },
    studio: {
      port: plan.ports.studio,
      api_url: JSON.stringify(`http://127.0.0.1:${plan.ports.supabase}`),
      openai_api_key: '""',
    },
    local_smtp: {
      enabled: false,
      port: plan.ports.mail,
      smtp_port: plan.ports.smtp,
      pop3_port: plan.ports.pop3,
    },
    storage: { enabled: false },
    auth: {
      enabled: true,
      site_url: JSON.stringify(plan.webUrl),
      additional_redirect_urls: JSON.stringify([plan.webUrl]),
    },
    edge_runtime: { enabled: edge, inspector_port: plan.ports.inspector },
    analytics: { enabled: false, port: plan.ports.analytics },
  };
  let section = "";
  const seen = new Set();
  const output = [];
  function finish() {
    for (const [key, value] of Object.entries(edits[section] || {})) {
      if (!seen.has(`${section}:${key}`)) output.push(`${key} = ${value}`);
    }
  }

  for (const line of source.split("\n")) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);

    if (header) {
      finish();
      section = header[1];
    }

    if (
      section.startsWith("functions.") &&
      !(edge && section === "functions.api")
    )
      continue;

    const entry = line.match(/^\s*([\w-]+)\s*=/);

    if (entry && Object.hasOwn(edits[section] || {}, entry[1])) {
      seen.add(`${section}:${entry[1]}`);
      output.push(`${entry[1]} = ${edits[section][entry[1]]}`);
    } else output.push(line);
  }

  finish();

  return output.join("\n");
}

function git(cwd, args) {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: cleanEnvironment(),
  });

  if (result.status !== 0)
    throw new Error(
      "Git command failed; confirm the revision and worktree registration.",
    );

  return result.stdout.trim();
}

async function primaryRoot() {
  const records = git(process.cwd(), ["worktree", "list", "--porcelain", "-z"]);

  const root = records
    .split("\0")
    .find((line) => line.startsWith("worktree "))
    ?.slice(9);

  if (!root) throw new Error("Cannot locate the primary Git worktree.");

  return realpath(root);
}

async function ensureDirectory(path) {
  try {
    if ((await lstat(path)).isSymbolicLink())
      throw new Error(`Refusing symbolic-link directory: ${path}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;

    await mkdir(path, { mode: 0o700 }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
  }

  if (!(await lstat(path)).isDirectory())
    throw new Error(`Expected directory: ${path}`);
}

async function json(path) {
  let content;

  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;

    throw error;
  }

  try {
    return JSON.parse(content);
  } catch {
    throw new Error(`Invalid JSON in ${path}.`);
  }
}

async function privateWrite(path, value) {
  await writeFile(path, value, { mode: 0o600 });
  await chmod(path, 0o600);
}

async function atomicJson(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await privateWrite(temporary, JSON.stringify(value, null, 2) + "\n");
  await rename(temporary, path);
}

// Linux process start time makes stale PID files safe even after PID reuse.
export async function processIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return null;

  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

    if (fields[0] === "Z") return null;

    return {
      pid,
      started: fields[19],
      boot: (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim(),
    };
  } catch {
    return null;
  }
}

async function alive(identity) {
  const current = identity && (await processIdentity(identity.pid));

  return Boolean(
    current &&
    current.started === identity.started &&
    current.boot === identity.boot,
  );
}

async function signalOwned(identity, signal = "SIGTERM") {
  if (!(await alive(identity))) return false;

  try {
    process.kill(-identity.pid, signal);

    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;

    throw error;
  }
}

/** HTTP alone is insufficient: the assigned listener must belong to this room's live group. */
export async function listenerOwnedByGroup(port, identity) {
  if (!(await alive(identity))) return false;

  const sockets = new Set();

  for (const path of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let table;

    try {
      table = await readFile(path, "utf8");
    } catch {
      continue;
    }

    for (const line of table.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);

      if (
        fields[3] === "0A" &&
        Number.parseInt(fields[1]?.split(":")[1], 16) === port
      )
        sockets.add(`socket:[${fields[9]}]`);
    }
  }

  if (!sockets.size) return false;

  for (const entry of await readdir("/proc", { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;

    try {
      const stat = await readFile(`/proc/${entry.name}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

      if (Number(fields[2]) !== identity.pid) continue;

      const directory = `/proc/${entry.name}/fd`;
      const descriptors = await readdir(directory);

      const links = await Promise.allSettled(
        descriptors.map((descriptor) => readlink(join(directory, descriptor))),
      );

      if (
        links.some(
          (link) => link.status === "fulfilled" && sockets.has(link.value),
        )
      )
        return await alive(identity);
    } catch {
      /* A room descendant can exit during inspection. */
    }
  }

  return false;
}

async function withLock(path, action) {
  // flock releases on exit/crash and avoids stale-file deletion races between allocators.
  const handle = await open(path, "a", 0o600);
  await handle.chmod(0o600);
  await handle.close();
  const child = spawn(
    "flock",
    [
      "--exclusive",
      "--wait",
      "30",
      path,
      process.execPath,
      "--eval",
      "process.stdout.write('locked'); process.stdin.resume();",
    ],
    { env: cleanEnvironment(), stdio: ["pipe", "pipe", "ignore"] },
  );
  await new Promise((resolve, reject) => {
    child.once("error", () =>
      reject(new Error("Linux flock is required for safe room operations.")),
    );
    child.once("exit", () =>
      reject(new Error(`Room operation is busy: ${path}`)),
    );
    child.stdout.once("data", resolve);
  });

  try {
    return await action();
  } finally {
    child.stdin.end();
  }
}

export async function portsAvailable(base, size = blockSize) {
  const servers = [];

  try {
    for (let port = base; port < base + size; port++) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: "0.0.0.0", port, exclusive: true }, resolve);
      });
      const ipv6 = createServer();
      servers.push(ipv6);

      try {
        await new Promise((resolve, reject) => {
          ipv6.once("error", reject);
          ipv6.listen(
            { host: "::", ipv6Only: true, port, exclusive: true },
            resolve,
          );
        });
      } catch (error) {
        if (!["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(error.code))
          throw error;
      }
    }

    return true;
  } catch {
    return false;
  } finally {
    await Promise.all(
      servers.map((server) => new Promise((resolve) => server.close(resolve))),
    );
  }
}

async function directoryEntries(path) {
  try {
    if (!(await lstat(path)).isDirectory())
      throw new Error(`Expected directory: ${path}`);

    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];

    throw error;
  }
}

function stateRoot(primary) {
  return join(primary, ".room", ".state");
}

async function initializeStateRoot(primary) {
  if (process.platform !== "linux")
    throw new Error("Room process ownership currently requires Linux /proc.");

  await ensureDirectory(join(primary, ".room"));
  const directory = stateRoot(primary);
  await ensureDirectory(directory);
  await chmod(directory, 0o700);

  return directory;
}

async function recordedPlan(primary, name) {
  const path = join(stateRoot(primary), name, "room.json");

  try {
    for (const directory of [
      join(primary, ".room"),
      stateRoot(primary),
      join(stateRoot(primary), name),
    ]) {
      if (!(await lstat(directory)).isDirectory())
        throw new Error(`Expected directory: ${directory}`);
    }

    if (!(await lstat(path)).isFile())
      throw new Error("Room allocation must be a regular file.");

    const manifest = await json(path);
    const expected = roomPlan(primary, name, manifest.slot);

    if (
      manifest.version === 2 &&
      typeof manifest.path === "string" &&
      resolve(manifest.path) === manifest.path &&
      !manifest.path.includes("\0")
    ) {
      expected.path = manifest.path;
      expected.version = 2;
    }

    if (JSON.stringify(manifest) !== JSON.stringify(expected))
      throw new Error("Room allocation has unexpected ownership or paths.");

    return expected;
  } catch (error) {
    if (error.code === "ENOENT") return null;

    throw error;
  }
}

async function recordedRooms(primary, entries) {
  return (
    await Promise.all(
      entries
        .filter(
          (entry) =>
            entry.isDirectory() &&
            entry.name.length <= 24 &&
            /^[a-z][a-z0-9]*(?:-[a-z0-9]+)?$/.test(entry.name),
        )
        .map((entry) => recordedPlan(primary, entry.name)),
    )
  ).filter(Boolean);
}

async function allocation(primary, name, path, rooms) {
  const directory = join(stateRoot(primary), name);
  await ensureDirectory(directory);

  const used = new Set(rooms.map((room) => room.slot));

  for (let slot = 0; slot < 2750; slot++) {
    if (used.has(slot) || !(await portsAvailable(firstPort + slot * blockSize)))
      continue;

    const plan = roomPlan(primary, name, slot);

    if (path !== plan.path) {
      plan.version = 2;
      plan.path = path;
    }

    await atomicJson(join(directory, "room.json"), plan);

    return plan;
  }

  throw new Error("No unused port block is available for this room.");
}

async function verifyWorktree(plan) {
  if (
    (await lstat(plan.path)).isSymbolicLink() ||
    (await realpath(plan.path)) !== plan.path
  )
    throw new Error("Refusing a symbolic-link room worktree.");

  const registered = git(plan.primary, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ])
    .split("\0")
    .includes(`worktree ${plan.path}`);

  if (
    !registered ||
    git(plan.path, ["rev-parse", "--show-toplevel"]) !== plan.path
  )
    throw new Error("Room is not a registered worktree of this repository.");

  return git(plan.path, ["rev-parse", "HEAD"]);
}

function statePath(plan) {
  return join(plan.stateDir, "runtime.json");
}

function logPath(plan, name) {
  return join(plan.stateDir, `${name}.log`);
}

function roomLog(plan, name) {
  const path = logPath(plan, name);
  let size;

  return (data) => {
    let remaining = Buffer.from(data);

    while (remaining.length) {
      const fd = openSync(
        path,
        constants.O_WRONLY |
          constants.O_APPEND |
          constants.O_CREAT |
          constants.O_NOFOLLOW,
        0o600,
      );

      try {
        if (size === undefined) {
          fchmodSync(fd, 0o600);
          size = fstatSync(fd).size;

          if (size > logBytes) ftruncateSync(fd, logBytes);
        }

        if (size >= logBytes) {
          renameSync(path, `${path}.1`);
          size = undefined;
          continue;
        }

        const chunk = remaining.subarray(0, logBytes - size);
        writeFileSync(fd, chunk);
        size += chunk.length;
        remaining = remaining.subarray(chunk.length);
      } finally {
        closeSync(fd);
      }
    }
  };
}

async function runPrivate(
  plan,
  command,
  args,
  env,
  label,
  active,
  track = async () => {},
  cwd = plan.path,
) {
  const log = roomLog(plan, label);
  const stdout = [];
  let outputBytes = 0;
  let logError;
  const child = spawn(
    process.execPath,
    [runner, "_command", command, ...args],
    {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  let commandCode;
  child.once("message", (code) => {
    commandCode = code;
  });

  const append = (data) => {
    try {
      log(data);
    } catch (error) {
      logError = error;
    }
  };

  child.stdout.on("data", (data) => {
    append(data);

    if (label === "supabase-status") {
      outputBytes += data.length;

      if (outputBytes <= logBytes) stdout.push(data);
    }
  });
  child.stderr.on("data", append);

  const completion = new Promise((resolve, reject) => {
    child.once("error", () =>
      reject(
        new Error(`${label} could not start. See ${logPath(plan, label)}`),
      ),
    );
    child.once("close", () =>
      commandCode === 0 && !logError && outputBytes <= logBytes
        ? resolve(Buffer.concat(stdout).toString())
        : reject(new Error(`${label} failed. See ${logPath(plan, label)}`)),
    );
  });

  // Attach handlers before awaiting process metadata, including spawn failures.
  completion.catch(() => {});
  const identity = await processIdentity(child.pid);

  if (identity) active.add(identity);

  const timeout = setTimeout(
    () => {
      signalOwned(identity, "SIGKILL").catch(() => {});
    },
    15 * 60 * 1000,
  );

  try {
    await track(identity ? [identity] : []);

    if (identity) child.send("start", () => {});

    return await completion;
  } finally {
    clearTimeout(timeout);

    if (await signalOwned(identity, "SIGKILL"))
      await completion.catch(() => {});

    if (identity) active.delete(identity);

    await track([]);
  }
}

function supabaseArgs(plan, command) {
  return [
    "--dir",
    join(plan.path, "apps/supabase"),
    "exec",
    ...(command === "functions" ? ["--"] : []),
    "supabase",
    "--workdir",
    join(plan.stateDir, "project"),
    command,
    ...(command === "status" ? ["-o", "json"] : []),
  ];
}

function edgeOrigin(plan) {
  return `http://127.0.0.1:${plan.ports.supabase}`;
}

export function edgeRealtimeEnvironment(plan, status) {
  const key = status.PUBLISHABLE_KEY || status.ANON_KEY;

  if (
    typeof key !== "string" ||
    !key.trim() ||
    typeof status.JWT_SECRET !== "string" ||
    Buffer.byteLength(status.JWT_SECRET) < 32
  )
    throw new Error("Supabase did not report local Realtime credentials.");

  return {
    api: { SUP_JWT_KEY: status.JWT_SECRET },
    web: {
      PUBLIC_SUPABASE_URL: edgeOrigin(plan),
      PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    },
  };
}

async function stageEdgeApi(plan) {
  // Copy only the built API. Never mount the checkout's private function settings.
  const source = join(plan.path, "apps/supabase/functions/api");
  const functions = join(plan.stateDir, "project/supabase/functions");
  const api = join(functions, "api");
  await ensureDirectory(functions);
  await ensureDirectory(api);
  await cp(join(source, "index.ts"), join(api, "index.ts"));
  await cp(join(source, "_generated"), join(api, "_generated"), {
    recursive: true,
    filter: async (path) => {
      const entry = await lstat(path);

      return entry.isDirectory() || (entry.isFile() && path.endsWith(".js"));
    },
  });
}

async function prepareEdgeRelay(plan, env) {
  const endpoint = new URL(env.S3_API_URL);
  const port = Number(endpoint.port);

  if (port < 1024 || endpoint.href !== `http://127.0.0.1:${port}${s3Path}`)
    throw new Error("Edge rooms require a loopback Wrangler R2 endpoint.");

  // Supabase injects the database URL. Keep the signing secret in the
  // private API environment alongside the room's local storage settings.
  const gateway = supabaseGateway(plan.project);
  endpoint.hostname = gateway;

  const settings = Object.fromEntries(
    [
      ...r2OverrideNames,
      "WEB_ORIGIN",
      "SESSION_TTL_DAYS",
      "NODE_ENV",
      "SUP_JWT_KEY",
    ]
      .filter((name) => env[name] !== undefined)
      .map((name) => [name, env[name]]),
  );

  settings.S3_API_URL = endpoint.href;
  await privateWrite(
    join(plan.stateDir, "edge.env"),
    Object.entries(settings)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join("\n") + "\n",
  );
  const relay = createRelay(port).listen(port, gateway);
  await once(relay, "listening");

  return relay;
}

function dockerRows(args, fields) {
  const query = spawnSync(
    "docker",
    [
      ...args,
      "--filter",
      `label=${projectLabel}`,
      "--format",
      [`{{.Label "${projectLabel}"}}`, ...fields].join("\t"),
    ],
    { env: cleanEnvironment(), encoding: "utf8", timeout: 5000 },
  );

  if (query.status !== 0) return null;

  return query.stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

function projectContainers() {
  return dockerRows(["ps", "-a"], ["{{.Names}}", "{{.State}}"]);
}

function projectNetworks() {
  return dockerRows(["network", "ls"], ["{{.Name}}"]);
}

function hasProject(rows, project) {
  return rows?.some(([label]) => label === project);
}

function processRecords(state) {
  return [...(state?.children || []), ...(state?.preparing || [])];
}

async function terminateProcesses(identities) {
  const signaled = await Promise.all(
    identities.map((identity) => signalOwned(identity)),
  );

  if (!signaled.some(Boolean)) return;

  await delay(1200);
  await Promise.all(
    identities.map((identity) => signalOwned(identity, "SIGKILL")),
  );
  const deadline = Date.now() + 1500;

  while ((await Promise.all(identities.map(alive))).some(Boolean)) {
    if (Date.now() >= deadline)
      throw new Error("Recorded room processes did not stop.");

    await delay(50);
  }
}

async function stopProject(plan, active, track) {
  const paths = [plan.primary];

  try {
    await verifyWorktree(plan);

    if (plan.path !== plan.primary) paths.unshift(plan.path);
  } catch {
    // A deleted worktree is not needed when the CLI receives the exact project ID.
  }

  let failure = new Error(
    "Install the repository dependencies to make the Supabase CLI available.",
  );

  for (const path of paths) {
    const executable = join(path, "apps/supabase/node_modules/.bin/supabase");

    try {
      await access(executable, constants.X_OK);
    } catch {
      continue;
    }

    try {
      await runPrivate(
        plan,
        executable,
        ["stop", "--project-id", plan.project],
        cleanEnvironment(),
        "supabase-stop",
        active,
        track,
        path,
      );
      const containers = projectContainers();
      const networks = projectNetworks();

      if (
        !containers ||
        !networks ||
        hasProject(containers, plan.project) ||
        hasProject(networks, plan.project)
      )
        throw new Error(`Could not verify Docker cleanup for ${plan.project}.`);

      return;
    } catch (error) {
      failure = error;
    }
  }

  throw failure;
}

async function httpOk(url, timeout = 5000) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    await response.body?.cancel();

    return response.ok;
  } catch {
    return false;
  }
}

async function servicesReady(plan, edge) {
  // Warm a single worker before Astro's proxy and server-rendered page
  // make concurrent requests against a cold Deno cache.
  if (edge) {
    const health = `${edgeOrigin(plan)}/functions/v1/api/v1/health`;

    if (!(await httpOk(health, 45000))) return false;

    if (!(await httpOk(`${plan.webUrl}/v1/health`))) return false;
  }

  return (
    await Promise.all([httpOk(`${plan.apiUrl}/health`), httpOk(plan.webUrl)])
  ).every(Boolean);
}

async function readiness(plan, state) {
  return (
    state.phase === "ready" &&
    (await alive(state.supervisor)) &&
    state.children?.length ===
      (await serviceCommands(plan, undefined, state.edge)).length &&
    (await Promise.all(state.children.map(alive))).every(Boolean) &&
    (
      await Promise.all([
        listenerOwnedByGroup(plan.ports.api, state.children[0]),
        listenerOwnedByGroup(plan.ports.web, state.children[1]),
      ])
    ).every(Boolean) &&
    (await servicesReady(plan, state.edge))
  );
}

async function seedSmoke(plan, env, require) {
  const { Client } = require("pg");
  const client = new Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  await client.connect();

  try {
    const vector = await client.query(
      "SELECT extname FROM pg_extension WHERE extname = 'vector'",
    );

    if (vector.rowCount !== 1)
      throw new Error("Room database is missing pgvector.");

    const migrations = await client.query(
      'SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );

    if (!migrations.rows[0]?.count)
      throw new Error("Room database has no deployed application migrations.");
  } finally {
    await client.end();
  }

  const response = await fetch(`${plan.apiUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: plan.webUrl },
    body: JSON.stringify({
      email: fixtures.organizerAdminEmails.amac,
      password: fixtures.password,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const profile = response.ok && (await response.json());
  const cookie = response.headers.get("set-cookie")?.split(";")[0];

  if (
    !profile ||
    profile.role !== "admin" ||
    !cookie?.startsWith("em_session=")
  )
    throw new Error(
      "Seeded admin login did not pass the room readiness check.",
    );

  try {
    const headers = { cookie, origin: plan.webUrl };
    const me = await fetch(`${plan.apiUrl}/me`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const account = me.ok && (await me.json());
    const organizer = account?.organizerMemberships?.[0];

    if (account?.id !== profile.id || !organizer?.slug)
      throw new Error(
        "Seeded admin session or organizer membership is missing.",
      );

    const catalog = await fetch(
      `${plan.apiUrl}/organizers/${encodeURIComponent(organizer.slug)}/catalog`,
      { signal: AbortSignal.timeout(15000) },
    );
    const page = catalog.ok && (await catalog.json());

    if (page?.organizer?.id !== organizer.id || !Array.isArray(page?.items))
      throw new Error(
        "Room readiness could not read the seeded organizer catalog.",
      );

    const mediaUrl = page.items.find(
      ({ collection, imageUrl }) =>
        collection === "packages" &&
        /^\/v1\/catalog-media\/[\w-]+$/.test(imageUrl ?? ""),
    )?.imageUrl;

    if (!mediaUrl)
      throw new Error(
        "Room readiness could not find a published package with a stored image.",
      );

    const image = await fetch(new URL(mediaUrl, plan.apiUrl), {
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });

    if (!image.ok || !(await image.arrayBuffer()).byteLength)
      throw new Error(
        "Room readiness could not read a stored package image. Check the storage bucket and object prefix.",
      );
  } finally {
    await fetch(`${plan.apiUrl}/auth/logout`, {
      method: "POST",
      headers: { cookie, origin: plan.webUrl },
      signal: AbortSignal.timeout(15000),
    });
  }
}

export async function serviceCommands(
  plan,
  config = join(plan.stateDir, "astro.config.mjs"),
  edge = false,
) {
  const manifest = await json(join(plan.path, "package.json"));

  return [
    // tsx watch stays alive after EADDRINUSE; the existing start script fails with the process.
    ["api", ["--filter", "@event-management/api", "start"]],
    [
      "web",
      [
        "--dir",
        join(plan.path, "apps/web"),
        "exec",
        "astro",
        "dev",
        // The room tracks its own server and can coexist with an existing Astro session.
        ...(plan.version === 2 ? ["--ignore-lock"] : []),
        "--config",
        relative(join(plan.path, "apps/web"), config),
        "--host",
        plan.ip,
        "--port",
        String(plan.ports.web),
      ],
    ],
    ...(manifest?.scripts?.["worker:background-jobs"]
      ? [["worker", ["worker:background-jobs"]]]
      : []),
    ...(edge
      ? [
          [
            "edge",
            [
              ...supabaseArgs(plan, "functions"),
              "serve",
              "api",
              "--env-file",
              join(plan.stateDir, "edge.env"),
            ],
          ],
        ]
      : []),
  ];
}

/** Keep a verified group leader alive until every service descendant has been terminated. */
function serviceProcess(args, command = "pnpm") {
  let stopping = false;
  function finish() {
    if (stopping) return;

    stopping = true;

    // This wrapper handles SIGTERM, while pnpm and its descendants receive it normally.
    try {
      process.kill(-process.pid, "SIGTERM");
    } catch {
      /* Group already exited. */
    }

    setTimeout(() => {
      try {
        process.kill(-process.pid, "SIGKILL");
      } catch {
        process.exit(1);
      }
    }, 1000);
  }
  process.on("SIGTERM", finish);
  process.on("SIGINT", finish);
  process.once("disconnect", finish);
  const child = spawn(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });
  child.once("error", finish);
  child.once("exit", (code) => {
    if (process.connected) process.send(code ?? 1, () => {});

    finish();
  });
}

async function supervise(plan, token) {
  const active = new Set();
  const children = [];
  let stopping = false;
  const supervisorLog = roomLog(plan, "supervisor");
  let state = await json(statePath(plan));
  const launchDeadline = Date.now() + 10000;

  while (
    state?.token === token &&
    !state.supervisor &&
    Date.now() < launchDeadline
  ) {
    await delay(50);
    state = await json(statePath(plan));
  }

  const identity = await processIdentity(process.pid);

  if (
    state?.token !== token ||
    state.supervisor?.pid !== identity?.pid ||
    state.supervisor?.started !== identity?.started ||
    state.supervisor?.boot !== identity?.boot
  )
    throw new Error("Supervisor launch no longer owns this room.");

  async function update(patch) {
    state = { ...state, ...patch, updatedAt: new Date().toISOString() };
    await atomicJson(statePath(plan), state);
  }

  const stop = () => {
    if (stopping) return;

    stopping = true;

    for (const identity of active) signalOwned(identity).catch(() => {});
  };

  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  function assertRunning() {
    if (stopping) throw new Error("Room startup was stopped.");
  }

  const run = async (args, env, label) => {
    assertRunning();

    const result = await runPrivate(
      plan,
      "pnpm",
      args,
      env,
      label,
      active,
      async (preparing) => {
        if (stopping)
          await Promise.all(preparing.map((identity) => signalOwned(identity)));

        await update({ preparing });
      },
    );

    assertRunning();

    return result;
  };

  let failed = false;
  let relay;

  try {
    await verifyWorktree(plan);
    await update({
      phase: "starting",
      stage: "checking checkout dependencies",
      children: [],
    });

    try {
      await run(
        ["--config.verify-deps-before-run=error", "exec", "node", "--version"],
        cleanEnvironment(),
        "install",
      );
    } catch {
      assertRunning();
      await update({ stage: "installing dependencies" });
      await run(
        ["install", "--frozen-lockfile"],
        cleanEnvironment(),
        "install",
      );
    }

    const require = createRequire(join(plan.path, "apps/api/package.json"));
    const dotenv = require("dotenv");
    const defaults = {
      ...dotenv.parse(await readFile(join(plan.path, "apps/api/.env.example"))),
      ...dotenv.parse(await readFile(join(plan.path, "apps/web/.env.example"))),
    };
    let overrides = {};

    try {
      overrides = dotenv.parse(
        await readFile(join(plan.stateDir, "overrides.env")),
      );
      // Older rooms can retain this obsolete setting in their override file.
      delete overrides.SALIKHA_SEED_PASSWORD;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    // Reject unsafe overrides before any database work.
    validateOverrides(overrides, plan.name);

    if (
      !(
        await lstat(
          join(plan.path, "apps/api/src/db/seed/check-config.ts"),
        ).catch((error) => {
          if (error.code === "ENOENT") return null;

          throw error;
        })
      )?.isFile()
    )
      throw new Error(
        "Choose a room revision that includes the SALIKHA demo seed.",
      );

    await ensureDirectory(join(plan.stateDir, "project"));
    await ensureDirectory(join(plan.stateDir, "project/supabase"));

    if (state.edge) {
      await update({ stage: "building local Edge API" });
      await run(["build:edge"], cleanEnvironment(), "build-edge");
      await stageEdgeApi(plan);
    }

    await privateWrite(
      join(plan.stateDir, "project/supabase/config.toml"),
      supabaseConfig(
        await readFile(join(plan.path, "apps/supabase/config.toml"), "utf8"),
        plan,
        state.edge,
      ),
    );
    await update({
      stage: "starting isolated Supabase",
      supabasePending: true,
    });
    await run(
      [
        ...supabaseArgs(plan, "start"),
        // Serve the prepared bundle once the database and R2 are ready.
        ...(state.edge ? ["--exclude", "edge-runtime"] : []),
      ],
      cleanEnvironment(),
      "supabase-start",
    );
    const status = JSON.parse(
      await run(
        supabaseArgs(plan, "status"),
        cleanEnvironment(),
        "supabase-status",
      ),
    );
    const env = runtimeEnvironment(plan, defaults, overrides, status);
    const realtime = state.edge ? edgeRealtimeEnvironment(plan, status) : null;
    await update({ stage: "checking local seed configuration" });
    await run(
      [
        "--filter",
        "@event-management/api",
        "exec",
        "tsx",
        "src/db/seed/check-config.ts",
      ],
      env,
      "seed-config",
    );
    const baseRuntimeEnv = { ...env };

    for (const name of r2OverrideNames) delete baseRuntimeEnv[name];

    await privateWrite(
      env.DOTENV_CONFIG_PATH,
      Object.entries(baseRuntimeEnv)
        .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
        .join("\n") + "\n",
    );
    await update({
      stage: "deploying migrations",
      ai: Boolean(env.AI_GATEWAY_API_KEY),
    });
    await run(["db:deploy"], baseRuntimeEnv, "migrations");
    await update({ stage: "seeding isolated database" });
    await run(["db:seed"], env, "seed");

    if (realtime) {
      Object.assign(env, realtime.api);
      await update({ stage: "connecting Edge to room storage" });
      relay = await prepareEdgeRelay(plan, env);
    }

    const webEnv = realtime
      ? {
          ...baseRuntimeEnv,
          ...realtime.web,
          PUBLIC_API_URL: "/v1",
          API_PROXY_TARGET: edgeOrigin(plan),
        }
      : baseRuntimeEnv;
    const config = join(plan.stateDir, "astro.config.mjs");
    await privateWrite(
      config,
      `import config from ${JSON.stringify(pathToFileURL(join(plan.path, "apps/web/astro.config.mjs")).href)};\nexport default {...config,cacheDir:${JSON.stringify(join(plan.stateDir, "astro-cache"))},server:{...config.server,host:${JSON.stringify(plan.ip)},port:${plan.ports.web}},vite:{...config.vite,cacheDir:${JSON.stringify(join(plan.stateDir, "vite-cache"))},envDir:${JSON.stringify(plan.stateDir)},server:{...config.vite?.server,strictPort:true}}};\n`,
    );
    await update({ stage: "starting room application services" });
    const exits = [];

    for (const [label, args] of await serviceCommands(
      plan,
      config,
      state.edge,
    )) {
      assertRunning();
      const log = roomLog(plan, label);
      const child = spawn(process.execPath, [runner, "_service", ...args], {
        cwd: plan.path,
        env:
          label === "web"
            ? webEnv
            : label === "edge"
              ? cleanEnvironment()
              : env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });

      const append = (data) => {
        try {
          log(data);
        } catch {
          exits.push(`${label} log`);
        }
      };

      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.once("error", () => exits.push(label));
      child.once("exit", () => exits.push(label));
      const identity = await processIdentity(child.pid);

      if (!identity)
        throw new Error(
          `${label} failed to start. See ${logPath(plan, label)}`,
        );

      active.add(identity);
      children.push(identity);

      if (stopping) await signalOwned(identity);

      await update({ children });
      assertRunning();
      child.send("start", (error) => {
        if (error) exits.push(label);
      });
    }

    const deadline = Date.now() + 180000;

    while (true) {
      assertRunning();

      if (exits.length)
        throw new Error(
          `Room service exited: ${exits.join(", ")}. See private service logs.`,
        );

      if (
        (
          await Promise.all([
            servicesReady(plan, state.edge),
            listenerOwnedByGroup(plan.ports.api, children[0]),
            listenerOwnedByGroup(plan.ports.web, children[1]),
          ])
        ).every(Boolean)
      )
        break;

      if (Date.now() > deadline)
        throw new Error(
          "API or website did not become available on its assigned room URL.",
        );

      await delay(1000);
    }

    await update({ stage: "checking database, seed login and catalog" });
    await seedSmoke(plan, env, require);

    if (state.edge) {
      await update({
        stage: "checking Edge login, catalog and media through Astro",
      });
      await seedSmoke({ ...plan, apiUrl: `${plan.webUrl}/v1` }, env, require);
    }

    // Do not declare readiness while a service failed during the smoke check.
    assertRunning();

    if (
      exits.length ||
      !(await Promise.all(children.map(alive))).every(Boolean) ||
      !(
        await Promise.all([
          listenerOwnedByGroup(plan.ports.api, children[0]),
          listenerOwnedByGroup(plan.ports.web, children[1]),
        ])
      ).every(Boolean)
    )
      throw new Error("A room service exited during readiness checks.");

    await update({
      phase: "ready",
      stage: "ready",
      checkedAt: new Date().toISOString(),
    });

    while (!stopping) {
      await delay(2000);

      if (
        !stopping &&
        (exits.length ||
          !(await Promise.all(children.map(alive))).every(Boolean))
      )
        throw new Error("A room service exited. See private service logs.");
    }
  } catch (error) {
    failed = !stopping;

    // Exception details can contain connection strings; keep them only in the private supervisor log.
    try {
      supervisorLog(`${error.stack || error}\n`);
    } catch {
      /* Failure to write logs cannot prevent cleanup. */
    }
  }

  relay?.close();
  relay?.closeAllConnections();

  try {
    await update({ phase: "stopping", stage: "stopping room services" });
    await terminateProcesses([...active]);

    if (state.supabasePending)
      await stopProject(plan, active, (preparing) => update({ preparing }));

    await update({
      phase: failed ? "failed" : "stopped",
      stage: failed
        ? "startup or runtime failed; see private logs"
        : "stopped; worktree and database preserved",
      children: [],
      preparing: [],
      supabasePending: false,
    });
  } catch (error) {
    await update({
      phase: "failed",
      stage: `cleanup incomplete; run pnpm room recover ${plan.name}`,
    });
    supervisorLog(`${error.stack || error}\n`);
  }
}

async function startRoom(primary, name, { revision, create, worktree, edge }) {
  const directory = await initializeStateRoot(primary);
  let token;
  let launched = false;
  let canceled = false;
  let plan;

  const cancel = () => {
    canceled = true;
  };

  process.on("SIGTERM", cancel);
  process.on("SIGINT", cancel);
  function assertWaiting() {
    if (canceled) throw new Error("Room startup was canceled.");
  }

  try {
    await withLock(join(directory, ".allocate.lock"), async () => {
      assertWaiting();
      const current = await recordedPlan(primary, name);
      const path = worktree ?? current?.path ?? join(primary, ".room", name);

      if (current && current.path !== path)
        throw new Error(`Room ${name} is already assigned to ${current.path}.`);

      if (
        create &&
        (await lstat(path).catch((error) => {
          if (error.code === "ENOENT") return null;

          throw error;
        }))
      )
        throw new Error(
          "Room destination already exists. Use start to prepare an existing room.",
        );

      const commit = create
        ? git(primary, [
            "rev-parse",
            "--verify",
            "--end-of-options",
            `${revision || "HEAD"}^{commit}`,
          ])
        : await verifyWorktree({ primary, path });
      const rooms = await recordedRooms(
        primary,
        await directoryEntries(directory),
      );
      const stateDirectory = join(directory, name);
      await ensureDirectory(stateDirectory);
      await withLock(join(stateDirectory, ".operation.lock"), async () => {
        const currentState = current && (await json(statePath(current)));

        if (
          ["starting", "ready"].includes(currentState?.phase) &&
          (await alive(currentState.supervisor))
        ) {
          if (edge && !currentState.edge)
            throw new Error("The active room was started without Edge.");

          plan = current;
          token = currentState.token;

          return;
        }

        const containers = projectContainers();

        if (!containers)
          throw new Error(
            "Cannot check managed room containers. Check Docker availability.",
          );

        for (const room of rooms) {
          const state = await json(statePath(room));

          if (
            (await alive(state?.supervisor)) ||
            state?.supabasePending ||
            (await Promise.all(processRecords(state).map(alive))).some(
              Boolean,
            ) ||
            containers.some(
              ([project, , status]) =>
                project === room.project &&
                !["created", "exited", "dead"].includes(status),
            )
          )
            throw new Error(
              `Managed room ${room.name} is active or needs recovery. Use pnpm room status ${room.name}, then stop or recover it.`,
            );
        }

        assertWaiting();

        if (!current) {
          const project = roomPlan(primary, name, 0).project;
          const volumes = dockerRows(["volume", "ls"], ["{{.Name}}"]);
          const networks = projectNetworks();

          if (!volumes || !networks)
            throw new Error(
              "Cannot check for unrecorded room resources. Check Docker availability.",
            );

          if (hasProject([...containers, ...volumes, ...networks], project))
            throw new Error(
              `Docker resources already carry the unrecorded project label ${project}. Choose a new room name.`,
            );
        }

        plan = current ?? (await allocation(primary, name, path, rooms));

        if (create) git(primary, ["worktree", "add", "--detach", path, commit]);

        if (!(await portsAvailable(plan.ports.api, 2)))
          throw new Error(
            "A room application port is already occupied. Stop its owner before starting this room.",
          );

        assertWaiting();
        token = randomUUID();
        await atomicJson(statePath(plan), {
          token,
          commit,
          edge,
          phase: "starting",
          stage: "launching supervisor",
          children: [],
          updatedAt: new Date().toISOString(),
        });
        launched = true;
        const child = spawn(
          process.execPath,
          [runner, "_supervise", primary, name, token],
          {
            cwd: primary,
            env: cleanEnvironment(),
            detached: true,
            stdio: "ignore",
          },
        );

        const launch = new Promise((resolve, reject) => {
          child.once("spawn", resolve);
          child.once("error", reject);
        });

        child.unref();
        await launch;
        const supervisor = await processIdentity(child.pid);

        if (!supervisor) throw new Error("Could not launch room supervisor.");

        // The supervisor waits for this registration before taking ownership of state writes.
        const latest = await json(statePath(plan));
        await atomicJson(statePath(plan), { ...latest, supervisor });
      });
    });

    let announced = "";

    while (true) {
      assertWaiting();
      const state = await json(statePath(plan));

      if (!state || state.token !== token)
        throw new Error("Room startup was superseded or stopped.");

      if (state.stage !== announced) {
        console.log(`[room:${name}] ${state.stage}`);
        announced = state.stage;
      }

      if (state.phase === "ready") {
        if (!(await readiness(plan, state)))
          throw new Error(
            `Room did not pass current readiness checks. Private logs: ${plan.stateDir}`,
          );

        const status = await roomStatus(plan, "ready");
        assertWaiting();
        console.log(JSON.stringify(status, null, 2));

        return;
      }

      if (
        ["failed", "stopped"].includes(state.phase) ||
        !(await alive(state.supervisor))
      )
        throw new Error(
          `Room is ${state.phase === "starting" ? "interrupted" : state.phase}. Private logs: ${plan.stateDir}`,
        );

      await delay(250);
    }
  } catch (error) {
    if (launched) {
      await withLock(join(plan.stateDir, ".operation.lock"), async () => {
        const state = await json(statePath(plan));

        if (state?.token !== token) return;

        if (
          ["failed", "stopped"].includes(state.phase) &&
          !state.supabasePending &&
          !processRecords(state).length
        )
          return;

        await stopRoomRuntime(plan, state, false);
      });
    }

    throw error;
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
  }
}

async function stopRoomRuntime(plan, state, recover) {
  if (await alive(state?.supervisor)) {
    if (recover)
      throw new Error(
        "Room has an active supervisor. Use pnpm room stop to stop it.",
      );

    await signalOwned(state.supervisor);
    const deadline = Date.now() + 60000;

    while ((await alive(state.supervisor)) && Date.now() < deadline)
      await delay(200);

    await terminateProcesses([state.supervisor]);
    // The supervisor may have recorded more children or completed cleanup after our first read.
    state = await json(statePath(plan));
  }

  await terminateProcesses(processRecords(state));
  const containers = projectContainers();
  const networks = projectNetworks();

  if (
    state?.supabasePending ||
    !containers ||
    !networks ||
    hasProject(containers, plan.project) ||
    hasProject(networks, plan.project)
  ) {
    const active = new Set();

    try {
      await stopProject(plan, active, async (preparing) => {
        state = { ...state, preparing, supabasePending: true };
        await atomicJson(statePath(plan), state);
      });
    } catch (error) {
      await atomicJson(statePath(plan), {
        ...state,
        phase: "failed",
        stage: `cleanup incomplete; run pnpm room recover ${plan.name}`,
        supabasePending: true,
      });

      throw error;
    }
  }

  await atomicJson(statePath(plan), {
    ...state,
    phase: "stopped",
    stage: "stopped; worktree and database preserved",
    children: [],
    preparing: [],
    supervisor: null,
    supabasePending: false,
    updatedAt: new Date().toISOString(),
  });
}

async function stopRoom(plan, recover) {
  await withLock(join(plan.stateDir, ".operation.lock"), async () => {
    await stopRoomRuntime(plan, await json(statePath(plan)), recover);
  });
  await printStatus(plan);
}

async function roomStatus(plan, checkedPhase) {
  const state = await json(statePath(plan));
  let phase = checkedPhase ?? state?.phase ?? "unprepared";
  const supervisorAlive = await alive(state?.supervisor);

  if (["starting", "stopping"].includes(phase) && !supervisorAlive)
    phase = "interrupted";

  let commit = state?.commit || null;

  try {
    commit = await verifyWorktree(plan);

    if (!checkedPhase && phase === "ready" && !(await readiness(plan, state)))
      phase = "unhealthy";
  } catch {
    phase = "worktree unavailable";
  }

  return {
    name: plan.name,
    state: phase,
    stage: state?.stage,
    path: plan.path,
    commit,
    web: plan.webUrl,
    api: plan.apiUrl,
    ...(state?.edge ? { edge: `${edgeOrigin(plan)}/functions/v1/api` } : {}),
    studio: `http://127.0.0.1:${plan.ports.studio}`,
    ports: plan.ports,
    project: plan.project,
    ai: state?.ai
      ? "configured in room overrides"
      : "unavailable (no room provider key)",
    logs: plan.stateDir,
    runtime: {
      recordedPhase: state?.phase ?? null,
      startedCommit: state?.commit ?? null,
      supervisorAlive,
      liveProcessIds: (
        await Promise.all(
          processRecords(state).map(async (record) =>
            (await alive(record)) ? record.pid : null,
          ),
        )
      ).filter(Boolean),
      supabaseCleanupPending: state?.supabasePending ?? null,
    },
  };
}

async function printStatus(plan) {
  console.log(JSON.stringify(await roomStatus(plan), null, 2));
}

async function inventory(primary, roots, entries, rooms) {
  const containers = projectContainers();
  const volumes = dockerRows(["volume", "ls"], ["{{.Name}}"]);
  const networks = projectNetworks();

  const projects = new Set(rooms.map((room) => room.project));

  const recordedNames = new Set(rooms.map((room) => room.name));

  const recordedPaths = new Set(rooms.map((room) => room.path));

  const forProject = (rows, project) =>
    rows?.filter(([label]) => label === project).map((row) => row.slice(1)) ??
    null;

  const unrecorded = (rows) =>
    rows?.filter(
      ([label]) => label.startsWith("room-") && !projects.has(label),
    ) ?? null;

  const roomStatuses = await Promise.all(
    rooms.map(async (room) => {
      const files = await directoryEntries(room.stateDir);

      const logSizes = await Promise.all(
        files
          .filter(
            (entry) =>
              entry.isFile() &&
              /^(?:supervisor|install|build-edge|supabase-start|supabase-status|supabase-stop|seed-config|migrations|seed|api|edge|web|worker)\.log(?:\.1)?$/.test(
                entry.name,
              ),
          )
          .map(async (entry) => {
            const file = await lstat(join(room.stateDir, entry.name)).catch(
              (error) => {
                if (error.code === "ENOENT") return null;

                throw error;
              },
            );

            return file?.isFile()
              ? { name: entry.name, bytes: file.size }
              : null;
          }),
      );

      return {
        ...(await roomStatus(room)),
        logFiles: logSizes.filter(Boolean),
        containers:
          forProject(containers, room.project)?.map(([name, state]) => ({
            name,
            state,
          })) ?? null,
        volumeNames: forProject(volumes, room.project)?.flat() ?? null,
        networkNames: forProject(networks, room.project)?.flat() ?? null,
      };
    }),
  );

  console.log(
    JSON.stringify(
      {
        primary,
        currentCheckout: git(process.cwd(), ["rev-parse", "--show-toplevel"]),
        rooms: roomStatuses,
        unrecordedEntries: {
          roomPaths: roots
            .map((entry) => join(primary, ".room", entry.name))
            .filter(
              (path) => path !== stateRoot(primary) && !recordedPaths.has(path),
            ),
          statePaths: entries
            .filter(
              (entry) =>
                !entry.name.startsWith(".") && !recordedNames.has(entry.name),
            )
            .map((entry) => join(stateRoot(primary), entry.name)),
          // Label observations only. A room-like label does not establish ownership.
          roomLikeDockerLabels: {
            containers:
              unrecorded(containers)?.map(([project, name, state]) => ({
                project,
                name,
                state,
              })) ?? null,
            volumes:
              unrecorded(volumes)?.map(([project, name]) => ({
                project,
                name,
              })) ?? null,
            networks:
              unrecorded(networks)?.map(([project, name]) => ({
                project,
                name,
              })) ?? null,
          },
        },
      },
      null,
      2,
    ),
  );
}

export async function main(args = process.argv.slice(2)) {
  const edge = args[0] === "start" && args.at(-1) === "--edge";

  if (edge) args = args.slice(0, -1);

  const [command, name, third, fourth] = args;

  if (command === "_service" || command === "_command") {
    const start = () =>
      command === "_service"
        ? serviceProcess(args.slice(1))
        : serviceProcess(args.slice(2), name);

    if (process.send) process.once("message", start);
    else start();

    return;
  }

  if (command === "_supervise") {
    const primary = await realpath(name);
    const plan = await recordedPlan(primary, validateName(third));

    if (!plan) throw new Error("Supervisor has no recorded allocation.");

    await supervise(plan, fourth);

    return;
  }

  const overview = ["list", "inventory"].includes(command);
  const worktreeOption =
    command === "start" &&
    third === "--worktree" &&
    fourth &&
    args.length === 4;

  if (
    ![
      "create",
      "start",
      "stop",
      "recover",
      "status",
      "list",
      "inventory",
    ].includes(command) ||
    (overview
      ? args.length !== 1
      : !worktreeOption &&
        (args.length < 2 || args.length > (command === "create" ? 3 : 2)))
  )
    throw new Error(
      "Usage: pnpm room create NAME [REVISION] | start NAME [--worktree PATH] [--edge] | stop NAME | recover NAME | status NAME | list | inventory",
    );

  const primary = await primaryRoot();

  if (overview) {
    const roots = await directoryEntries(join(primary, ".room"));
    const entries = await directoryEntries(stateRoot(primary));
    const rooms = await recordedRooms(primary, entries);

    if (command === "inventory")
      await inventory(primary, roots, entries, rooms);
    else for (const room of rooms) await printStatus(room);

    return;
  }

  validateName(name);

  if (command === "create" || command === "start") {
    await startRoom(primary, name, {
      create: command === "create",
      edge,
      revision: third,
      worktree: worktreeOption ? resolve(fourth) : undefined,
    });

    return;
  }

  const plan = await recordedPlan(primary, name);

  if (!plan)
    throw new Error("Room has no runtime allocation; run start NAME first.");

  if (command === "status") await printStatus(plan);
  else await stopRoom(plan, command === "recover");
}

if (process.argv[1] && resolve(process.argv[1]) === runner) {
  main().catch((error) => {
    console.error(`[room] ${error.message}`);
    process.exitCode = 1;
  });
}
