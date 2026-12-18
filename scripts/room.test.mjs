import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import {
  cleanEnvironment,
  edgeRealtimeEnvironment,
  portsAvailable,
  processIdentity,
  listenerOwnedByGroup,
  serviceCommands,
  roomPlan,
  runtimeEnvironment,
  supabaseConfig,
  validateName,
} from "./room.mjs";

test("room names accept short purpose names and reject traversal, flags and nested names", () => {
  for (const name of ["test", "chat-fix", "pr45", "quotes-api"])
    assert.equal(validateName(name), name);

  for (const name of [
    "",
    "..",
    "../main",
    "/tmp/test",
    "a/b",
    ".state",
    "-test",
    "Chat",
    "chat-fix-api",
    "a".repeat(25),
    "test\n",
  ])
    assert.throws(() => validateName(name));
});

test("allocations separate every room port, browser cookie host and Docker project", () => {
  const first = roomPlan("/repo", "test", 0);
  const next = roomPlan("/repo", "chat-fix", 1);
  assert.equal(first.base, 20000);
  assert.equal(next.base, 20016);
  assert.equal(first.ip, "127.77.0.1");
  assert.notEqual(
    new URL(first.webUrl).hostname,
    new URL(next.webUrl).hostname,
  );
  assert.notEqual(new URL(first.webUrl).hostname, "127.0.0.1");
  assert.equal(new URL(first.apiUrl).hostname, new URL(first.webUrl).hostname);
  assert.equal(
    new Set([...Object.values(first.ports), ...Object.values(next.ports)]).size,
    24,
  );
  assert.notEqual(first.project, next.project);
  assert.notEqual(first.project, roomPlan("/other-repo", "test", 0).project);
  assert.deepEqual(roomPlan("/repo", "test", 0), first);
  assert.throws(() => roomPlan("/repo", "test", -1));
  assert.throws(() => roomPlan("/repo", "test", 3000));
});

test("inherited provider, database, dotenv and executable injection settings are omitted", () => {
  const result = cleanEnvironment({
    PATH: "/bin",
    HOME: "/home/user",
    DB_PASSWORD: "main-secret",
    SUPABASE_DB_URL: "postgresql://main",
    AI_GATEWAY_API_KEY: "main-provider",
    FIREBASE_PRIVATE_KEY: "main-firebase",
    NODE_OPTIONS: "--require malicious.js",
    DOTENV_CONFIG_PATH: "/main/.env",
    PUBLIC_API_URL: "https://main.example",
  });
  assert.equal(result.PATH, "/bin");
  assert.equal(result.HOME, "/home/user");
  assert.equal(result.ASTRO_DEV_BACKGROUND, "0");

  for (const name of [
    "DB_PASSWORD",
    "SUPABASE_DB_URL",
    "AI_GATEWAY_API_KEY",
    "FIREBASE_PRIVATE_KEY",
    "NODE_OPTIONS",
    "DOTENV_CONFIG_PATH",
    "PUBLIC_API_URL",
  ])
    assert.equal(result[name], undefined);
});

function localStatus(plan) {
  return {
    DB_URL: `postgresql://postgres:local-password@127.0.0.1:${plan.ports.db}/postgres`,
    API_URL: `http://127.0.0.1:${plan.ports.supabase}`,
  };
}

const storageOverrides = {
  S3_API_URL: "http://127.0.0.1:8787/cdn-cgi/local/r2/s3",
  R2_ACCESS_KEY_ID: "room-test-key",
  R2_SECRET_ACCESS_KEY: "room-test-secret",
  R2_BUCKET_NAME: "test-media",
  R2_OBJECT_PREFIX: "test-rooms/test/fixture",
};

test("runtime targets use only CLI credentials at assigned room ports and explicit opt-in AI", () => {
  const plan = roomPlan("/repo", "test", 0);
  const env = runtimeEnvironment(
    plan,
    {
      TEXT_MODEL: "default-model",
      AI_GATEWAY_API_KEY: "example-must-not-be-used",
      DB_PASSWORD: "example-password",
    },
    { ...storageOverrides, AI_GATEWAY_API_KEY: "opt-in-key" },
    localStatus(plan),
    { PATH: "/bin", DB_PORT: "5432", FIREBASE_PROJECT_ID: "main" },
  );
  assert.equal(env.DB_HOST, "127.0.0.1");
  assert.equal(env.SUPABASE_DB_URL, localStatus(plan).DB_URL);
  assert.equal(env.DB_PORT, String(plan.ports.db));
  assert.equal(env.DB_PASSWORD, "local-password");
  assert.equal(env.DB_NAME, "postgres");
  assert.equal(env.R2_BUCKET_NAME, "test-media");
  assert.equal(env.PUBLIC_API_URL, plan.apiUrl);
  assert.equal(env.WEB_ORIGIN, plan.webUrl);
  assert.equal(env.API_PROXY_TARGET, "");
  assert.equal(env.TEXT_MODEL, "default-model");
  assert.equal(env.AI_GATEWAY_API_KEY, "opt-in-key");
  assert.equal(env.DOTENV_CONFIG_PATH, "/repo/.room/.state/test/runtime.env");
  assert.equal(env.FIREBASE_PROJECT_ID, "");
  assert.equal(env.PUBLIC_FIREBASE_API_KEY, "");
  assert.equal(
    runtimeEnvironment(plan, {}, storageOverrides, localStatus(plan), {
      AI_GATEWAY_API_KEY: "inherited",
    }).AI_GATEWAY_API_KEY,
    undefined,
  );
});

test("R2 room overrides require complete settings and a room-specific prefix", () => {
  const plan = roomPlan("/repo", "test", 0);
  const status = localStatus(plan);
  assert.throws(
    () => runtimeEnvironment(plan, {}, {}, status),
    /Missing R2 room override: S3_API_URL/,
  );
  assert.equal(
    runtimeEnvironment(plan, {}, storageOverrides, status).R2_OBJECT_PREFIX,
    storageOverrides.R2_OBJECT_PREFIX,
  );
  assert.throws(
    () =>
      runtimeEnvironment(
        plan,
        {},
        { ...storageOverrides, R2_OBJECT_PREFIX: "test-rooms/other/fixture" },
        status,
      ),
    /require R2_OBJECT_PREFIX/,
  );
  assert.throws(
    () =>
      runtimeEnvironment(
        plan,
        {},
        { ...storageOverrides, R2_ACCESS_KEY_ID: "" },
        status,
      ),
    /Missing R2 room override: R2_ACCESS_KEY_ID/,
  );
  assert.throws(
    () =>
      runtimeEnvironment(
        plan,
        {},
        {
          ...storageOverrides,
          S3_API_URL: "https://example.r2.cloudflarestorage.com",
        },
        status,
      ),
    /local Wrangler S3 endpoint/,
  );
});

test("unsafe override names and CLI targets outside the room fail before deployment", () => {
  const plan = roomPlan("/repo", "test", 0);

  for (const name of [
    "DB_HOST",
    "DB_PORT",
    "DB_PASSWORD",
    "SUPABASE_DB_URL",
    "SUPABASE_URL",
    "PUBLIC_API_URL",
    "WEB_ORIGIN",
    "DOTENV_CONFIG_PATH",
    "NODE_OPTIONS",
    "GOOGLE_APPLICATION_CREDENTIALS",
  ])
    assert.throws(
      () =>
        runtimeEnvironment(plan, {}, { [name]: "unsafe" }, localStatus(plan)),
      /Unsupported room override/,
    );

  for (const DB_URL of [
    "postgresql://postgres:password@db.example:20003/postgres",
    "postgresql://postgres:password@127.0.0.1:54322/postgres",
    "postgresql://postgres:password@127.0.0.1:20003/main",
    "postgresql://other:password@127.0.0.1:20003/postgres",
  ])
    assert.throws(
      () =>
        runtimeEnvironment(plan, {}, storageOverrides, {
          ...localStatus(plan),
          DB_URL,
        }),
      /outside this room/,
    );

  assert.throws(
    () =>
      runtimeEnvironment(plan, {}, storageOverrides, {
        ...localStatus(plan),
        API_URL: "http://127.0.0.1:54321",
      }),
    /outside this room/,
  );
  assert.throws(
    () =>
      runtimeEnvironment(plan, {}, storageOverrides, {
        ...localStatus(plan),
        DB_URL: localStatus(plan).DB_URL.replace(":local-password@", "@"),
      }),
    /credentials/,
  );
});

test("generated Supabase config disables Storage and keeps database features while isolating every configured port", async () => {
  const plan = roomPlan("/repo", "test", 0);
  const source = await readFile(
    new URL("../apps/supabase/config.toml", import.meta.url),
    "utf8",
  );
  const result = supabaseConfig(source, plan);
  assert.match(result, /\[realtime\]\s*\nenabled = false/);
  assert.match(
    supabaseConfig(source, plan, true),
    /\[realtime\]\s*\nenabled = true/,
  );
  assert.match(result, new RegExp(`project_id = "${plan.project}"`));

  for (const port of [54320, 54321, 54322, 54323, 54324, 54327, 54329, 8083])
    assert.doesNotMatch(
      result,
      new RegExp(`^\\s*\\w*port\\s*=\\s*${port}$`, "m"),
    );

  for (const port of Object.entries(plan.ports)
    .filter(([key]) => !["api", "web"].includes(key))
    .map(([, port]) => port))
    assert.match(
      result,
      new RegExp(
        `(?:port|shadow_port|inspector_port|smtp_port|pop3_port) = ${port}`,
      ),
    );

  assert.match(result, /\[storage\]\s*\nenabled = false/);
  assert.doesNotMatch(result, /\[storage\.buckets\./);
  assert.match(result, /\[db\.migrations\][\s\S]*?enabled = false/);
  assert.match(result, /\[db\.seed\][\s\S]*?enabled = false/);
  assert.match(result, /sql_paths = \[\]/);
  assert.doesNotMatch(result, /\[functions\.api\]/);
  assert.doesNotMatch(result, /entrypoint\s*=/);
  assert.match(result, new RegExp(`site_url = "${plan.webUrl}"`));
  assert.match(result, /\[edge_runtime\]\s*\nenabled = false/);
  assert.match(result, /\[analytics\]\s*\nenabled = false/);
});

test("Edge rooms expose only the local Realtime URL and public key to the web app", () => {
  const plan = roomPlan("/repo", "test", 0);
  const status = { JWT_SECRET: "x".repeat(32), ANON_KEY: "anon" };
  const { api, web } = edgeRealtimeEnvironment(plan, {
    ...status,
    PUBLISHABLE_KEY: "publishable",
  });

  assert.deepEqual(api, { SUP_JWT_KEY: status.JWT_SECRET });
  assert.deepEqual(web, {
    PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + plan.ports.supabase,
    PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
  });
  assert.equal(
    edgeRealtimeEnvironment(plan, status).web.PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    "anon",
  );

  for (const incomplete of [
    { ...status, JWT_SECRET: "short" },
    { ...status, ANON_KEY: "" },
  ])
    assert.throws(
      () => edgeRealtimeEnvironment(plan, incomplete),
      /Realtime credentials/,
    );
});

test("port allocator detects an actual listener and releases failed probes", async () => {
  const listener = createServer();
  await new Promise((resolve) =>
    listener.listen({ host: "0.0.0.0", port: 0 }, resolve),
  );
  const port = listener.address().port;

  try {
    assert.equal(await portsAvailable(port, 1), false);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }

  assert.equal(await portsAvailable(port, 1), true);
  assert.equal(await portsAvailable(port, 1), true);
});

test("process ownership includes Linux start time and boot identity", async () => {
  const identity = await processIdentity(process.pid);
  assert.equal(identity.pid, process.pid);
  assert.match(identity.started, /^\d+$/);
  assert.match(identity.boot, /^[a-f0-9-]{36}$/);
  assert.deepEqual(await processIdentity(process.pid), identity);
  assert.equal(await processIdentity(-1), null);
  assert.equal(await processIdentity(2147483647), null);
});

test("port allocator detects IPv6-only listeners needed by the Node API", async (context) => {
  const listener = createServer();

  try {
    await new Promise((resolve, reject) => {
      listener.once("error", reject);
      listener.listen({ host: "::1", ipv6Only: true, port: 0 }, resolve);
    });
  } catch (error) {
    if (["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(error.code)) {
      context.skip("IPv6 is unavailable on this host");

      return;
    }

    throw error;
  }

  try {
    assert.equal(await portsAvailable(listener.address().port, 1), false);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("Astro resolves the planned relative config and the API command fails with its process", async () => {
  const plan = roomPlan("/repo", "test", 0);
  const commands = Object.fromEntries(await serviceCommands(plan));
  const boundCommands = Object.fromEntries(
    await serviceCommands({ ...plan, version: 2 }),
  );

  assert.ok(boundCommands.web.includes("--ignore-lock"));
  assert.ok(!commands.web.includes("--ignore-lock"));
  assert.deepEqual(commands.api, [
    "--filter",
    "@event-management/api",
    "start",
  ]);
  const webRoot = join(plan.path, "apps/web");
  const configArgument = commands.web[commands.web.indexOf("--config") + 1];
  const expected = join(plan.stateDir, "astro.config.mjs");
  const { resolveConfigPath } =
    await import("../apps/web/node_modules/astro/dist/core/config/config.js");

  const path = await resolveConfigPath({
    root: webRoot,
    configFile: configArgument,
    fs: { existsSync: (path) => path === expected },
  });

  assert.equal(path, expected);
});

test("rooms start a worker only when the selected revision provides its command", async () => {
  const directory = await mkdtemp(join(tmpdir(), "clemora-room-revision-"));
  const plan = { ...roomPlan("/repo", "test", 0), path: directory };

  try {
    for (const enabled of [false, true]) {
      await writeFile(
        join(directory, "package.json"),
        JSON.stringify({
          scripts: enabled
            ? { "worker:background-jobs": "node worker.js" }
            : {},
        }),
      );
      const commands = await serviceCommands(plan);

      assert.deepEqual(
        commands.map(([name]) => name),
        enabled ? ["api", "web", "worker"] : ["api", "web"],
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test(
  "listener ownership rejects unrelated HTTP on a planned port",
  { timeout: 10000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "clemora-room-listener-"));
    const portFile = join(directory, "listener.port");
    await writeFile(
      join(directory, "pnpm"),
      `#!${process.execPath}\nconst {createServer}=require('node:net');const {writeFileSync}=require('node:fs');const server=createServer();server.listen(0,'127.0.0.1',()=>writeFileSync(${JSON.stringify(portFile)},String(server.address().port)));\n`,
      { mode: 0o700 },
    );
    const wrapper = spawn(
      process.execPath,
      [new URL("./room.mjs", import.meta.url).pathname, "_service"],
      {
        env: {
          ...cleanEnvironment(),
          PATH: `${directory}:${process.env.PATH}`,
        },
        detached: true,
        stdio: "ignore",
      },
    );
    const foreign = createServer();
    await new Promise((resolve) =>
      foreign.listen({ host: "127.0.0.1", port: 0 }, resolve),
    );

    try {
      let port;
      const deadline = Date.now() + 5000;

      while (Date.now() < deadline) {
        try {
          port = Number(await readFile(portFile, "utf8"));
          break;
        } catch {
          await delay(25);
        }
      }

      assert.ok(port, "mock service is listening");
      const identity = await processIdentity(wrapper.pid);
      assert.equal(await listenerOwnedByGroup(port, identity), true);
      assert.equal(
        await listenerOwnedByGroup(foreign.address().port, identity),
        false,
      );
      assert.equal(
        await listenerOwnedByGroup(port, { ...identity, started: "0" }),
        false,
      );
    } finally {
      try {
        process.kill(-wrapper.pid, "SIGKILL");
      } catch {
        /* Already stopped. */
      }

      await new Promise((resolve) => foreign.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "service supervisor kills descendants after the package runner exits",
  { timeout: 10000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "clemora-room-test-"));
    const pidFile = join(directory, "descendant.pid");
    const executable = join(directory, "pnpm");
    await writeFile(
      executable,
      `#!${process.execPath}\nconst {spawn}=require('node:child_process');const {writeFileSync}=require('node:fs');const child=spawn(process.execPath,['-e',\"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)\"],{stdio:'ignore'});writeFileSync(${JSON.stringify(pidFile)},String(child.pid));setTimeout(()=>process.exit(1),200);\n`,
      { mode: 0o700 },
    );
    const wrapper = spawn(
      process.execPath,
      [new URL("./room.mjs", import.meta.url).pathname, "_service"],
      {
        env: {
          ...cleanEnvironment(),
          PATH: `${directory}:${process.env.PATH}`,
        },
        detached: true,
        stdio: "ignore",
      },
    );
    let descendant;

    try {
      const deadline = Date.now() + 5000;

      while (Date.now() < deadline) {
        try {
          descendant = Number(await readFile(pidFile, "utf8"));
          break;
        } catch {
          await delay(25);
        }
      }

      assert.ok(descendant, "mock runner spawned its descendant");

      while (
        Date.now() < deadline &&
        ((await processIdentity(wrapper.pid)) ||
          (await processIdentity(descendant)))
      )
        await delay(50);

      assert.equal(await processIdentity(wrapper.pid), null);
      assert.equal(await processIdentity(descendant), null);
    } finally {
      try {
        process.kill(-wrapper.pid, "SIGKILL");
      } catch {
        /* Already stopped. */
      }

      await rm(directory, { recursive: true, force: true });
    }
  },
);

// Run the public CLI with real Git, locks, process groups and HTTP listeners.
function roomFixtureCommand(root) {
  const fs = require("node:fs");
  const path = require("node:path");
  const name = path.basename(process.argv[1]);
  const args = process.argv.slice(2);
  const events = path.join(root, "events.jsonl");
  const dockerState = path.join(root, "docker.json");
  const mode = fs.readFileSync(path.join(root, "mode"), "utf8");
  const rows = JSON.parse(fs.readFileSync(dockerState, "utf8"));

  if (name === "docker") {
    for (const kind of ["ps", "volume", "network"].filter(
      (kind) => args[0] === kind,
    ))
      for (const row of rows[kind]) console.log(row.join("\t"));

    return;
  }

  fs.appendFileSync(
    events,
    JSON.stringify({ name, args, cwd: process.cwd(), pid: process.pid }) + "\n",
  );

  if (name === "supabase") {
    if (args[0] !== "stop" || args[1] !== "--project-id" || args.length !== 3)
      throw new Error("Expected an exact, non-destructive stop");

    rows.ps = rows.ps.filter(([project]) => project !== args[2]);
    rows.network = rows.network.filter(([project]) => project !== args[2]);
    fs.writeFileSync(dockerState, JSON.stringify(rows));

    return;
  }

  if (args.includes("--workdir")) {
    const workdir = args[args.indexOf("--workdir") + 1];
    const config = fs.readFileSync(
      path.join(workdir, "supabase/config.toml"),
      "utf8",
    );
    const project = JSON.parse(config.match(/^project_id = (.+)$/m)[1]);

    if (args.includes("start")) {
      rows.ps.push([project, "supabase_db_" + project, "running"]);
      rows.volume.push([project, "supabase_db_" + project]);
      fs.writeFileSync(dockerState, JSON.stringify(rows));
    } else {
      const port = (section) =>
        config.match(new RegExp("\\[" + section + "\\]\\nport = (\\d+)"))[1];

      console.log(
        JSON.stringify({
          DB_URL:
            "postgresql://postgres:fake@127.0.0.1:" + port("db") + "/postgres",
          API_URL: "http://127.0.0.1:" + port("api"),
        }),
      );
    }

    return;
  }

  if (args[0] === "db:deploy" && mode === "fail") {
    process.stderr.write(Buffer.alloc(9 * 1024 * 1024, 0x58));
    process.exitCode = 1;

    return;
  }

  if (args[0] === "db:seed" && mode === "cancel") {
    setInterval(() => {}, 1000);

    return;
  }

  if (args.includes("astro") || args.includes("start")) {
    const { createServer } = require("node:http");

    const server = createServer((request, response) => {
      let data = {};

      switch (request.url) {
        case "/v1/auth/login":
          response.setHeader("Set-Cookie", "em_session=fake");
          data = { id: "admin", role: "admin" };
          break;
        case "/v1/me":
          data = {
            id: "admin",
            organizerMemberships: [{ id: "org", slug: "test" }],
          };
          break;
        case "/v1/organizers/test/catalog":
          data = {
            organizer: { id: "org" },
            items: [
              { collection: "packages", imageUrl: "/v1/catalog-media/test" },
            ],
          };
          break;
      }

      response.end(JSON.stringify(data));
    });

    if (args.includes("astro")) {
      server.listen(
        Number(args[args.indexOf("--port") + 1]),
        args[args.indexOf("--host") + 1],
      );
    } else {
      server.listen(
        Number(process.env.API_PORT),
        new URL(process.env.PUBLIC_API_URL).hostname,
      );
    }
  }
}

async function eventually(check) {
  const deadline = Date.now() + 12000;

  while (Date.now() < deadline) {
    const value = await check();

    if (value) return value;

    await delay(50);
  }

  assert.fail("Timed out waiting for room fixture state");
}

async function roomFixture(context, mode = "ready") {
  const root = await mkdtemp(join(tmpdir(), "room-cli-"));
  const primary = join(root, "primary");
  const bin = join(root, "bin");
  const dockerFile = join(root, "docker.json");
  const foreign = ["unrelated", "supabase_db_unrelated", "running"];
  const roomScript = new URL("./room.mjs", import.meta.url).pathname;
  const started = [];

  context.after(async () => {
    for (const child of started)
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGINT");

    await Promise.all(started.map(({ done }) => done));

    for (const entry of await readdir(join(primary, ".room/.state")).catch(
      () => [],
    )) {
      const state = await readFile(
        join(primary, ".room/.state", entry, "runtime.json"),
        "utf8",
      )
        .then(JSON.parse)
        .catch(() => null);

      if (state?.supervisor && (await processIdentity(state.supervisor.pid)))
        await run(["stop", entry]).done;
    }

    await rm(root, { recursive: true, force: true });
  });

  function git(args, cwd = primary) {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);

    return result.stdout.trim();
  }

  await mkdir(primary);
  await mkdir(bin);
  await writeFile(join(root, "mode"), mode);
  await writeFile(join(root, "events.jsonl"), "");
  await writeFile(
    dockerFile,
    JSON.stringify({
      ps: [foreign],
      volume: [["unrelated", "supabase_db_unrelated"]],
      network: [["unrelated", "supabase_network_unrelated"]],
    }),
  );
  const executable = `#!${process.execPath}\n(${roomFixtureCommand.toString()})(${JSON.stringify(root)});\n`;
  await Promise.all(
    ["docker", "pnpm"].map((name) =>
      writeFile(join(bin, name), executable, { mode: 0o700 }),
    ),
  );

  git(["init", "-q"]);

  for (const directory of ["apps/api/src/db/seed", "apps/web", "apps/supabase"])
    await mkdir(join(primary, directory), { recursive: true });

  for (const file of ["package.json", "apps/api/package.json"])
    await writeFile(join(primary, file), "{}");

  for (const file of [
    "apps/api/.env.example",
    "apps/web/.env.example",
    "apps/api/src/db/seed/check-config.ts",
  ])
    await writeFile(join(primary, file), "");

  await writeFile(
    join(primary, "apps/supabase/config.toml"),
    'project_id = "dummy"\n[api]\nport = 1000\n[db]\nport = 1001\n',
  );
  git(["add", "."]);
  git([
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "fixture",
  ]);
  const cliDir = join(primary, "apps/supabase/node_modules/.bin");
  await mkdir(cliDir, { recursive: true });
  await writeFile(join(cliDir, "supabase"), executable, { mode: 0o700 });

  async function checkout(name) {
    const path = join(root, name);
    git(["worktree", "add", "--detach", path, "HEAD"]);
    const modules = join(path, "apps/api/node_modules");

    for (const module of ["dotenv", "pg"])
      await mkdir(join(modules, module), { recursive: true });

    await writeFile(
      join(modules, "dotenv/index.js"),
      "exports.parse = (value) => require('node:util').parseEnv(value.toString());",
    );
    await writeFile(
      join(modules, "pg/index.js"),
      "exports.Client = class { async connect() {} async end() {} async query() { return { rowCount: 1, rows: [{ count: 1 }] }; } };",
    );

    return path;
  }

  async function prepare(name) {
    const directory = roomPlan(primary, name, 0).stateDir;
    await mkdir(directory, { recursive: true });
    const overrides = {
      ...storageOverrides,
      R2_OBJECT_PREFIX: `test-rooms/${name}/fixture`,
    };
    await writeFile(
      join(directory, "overrides.env"),
      Object.entries(overrides)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n"),
      { mode: 0o600 },
    );

    return directory;
  }

  function run(args, cwd = primary) {
    const child = spawn(process.execPath, [roomScript, ...args], {
      cwd,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => {
      stdout += data;
    });
    child.stderr.on("data", (data) => {
      stderr += data;
    });
    child.done = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, stdout, stderr }));
    });
    started.push(child);

    return child;
  }

  return {
    primary,
    checkout,
    prepare,
    run,
    dockerFile,
    foreign,
    git,
    readDocker: async () => JSON.parse(await readFile(dockerFile, "utf8")),
    events: async () =>
      (await readFile(join(root, "events.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(JSON.parse),
  };
}

test("inventory and status inspect manifests and footprints without creating or chmodding state", async (context) => {
  const fixture = await roomFixture(context);
  const fresh = await fixture.run(["inventory"]).done;
  assert.equal(fresh.code, 0, fresh.stderr);
  assert.deepEqual(JSON.parse(fresh.stdout).rooms, []);
  assert.equal((await fixture.run(["list"]).done).stdout, "");
  assert.equal((await fixture.run(["status", "unknown"]).done).code, 1);
  await assert.rejects(lstat(join(fixture.primary, ".room")), /ENOENT/);

  const plan = roomPlan(fixture.primary, "legacy", 0);
  const unrecorded = roomPlan(fixture.primary, "leftover", 1);
  await fixture.prepare(plan.name);
  await fixture.prepare(unrecorded.name);
  await writeFile(join(plan.stateDir, "room.json"), JSON.stringify(plan));
  await writeFile(join(plan.stateDir, "api.log"), "private token");
  const docker = await fixture.readDocker();
  docker.volume.push(
    [plan.project, "known-volume"],
    [unrecorded.project, "unrecorded-volume"],
  );
  await writeFile(fixture.dockerFile, JSON.stringify(docker));
  const stateRoot = join(plan.stateDir, "..");
  await chmod(stateRoot, 0o755);
  const checkout = await fixture.checkout("inspection");
  const result = await fixture.run(["inventory"], checkout).done;
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(
    result.stdout,
    /private token|room-test-secret|supabase_db_unrelated/,
  );
  const inventory = JSON.parse(result.stdout);
  assert.equal(inventory.currentCheckout, checkout);
  assert.equal(inventory.rooms[0].project, plan.project);
  assert.equal(inventory.rooms[0].state, "worktree unavailable");
  assert.deepEqual(inventory.rooms[0].volumeNames, ["known-volume"]);
  assert.deepEqual(inventory.rooms[0].logFiles, [
    { name: "api.log", bytes: 13 },
  ]);
  assert.deepEqual(inventory.unrecordedEntries.statePaths, [
    unrecorded.stateDir,
  ]);
  assert.deepEqual(inventory.unrecordedEntries.roomLikeDockerLabels.volumes, [
    { project: unrecorded.project, name: "unrecorded-volume" },
  ]);
  assert.equal((await fixture.run(["status", plan.name]).done).code, 0);
  assert.equal((await lstat(stateRoot)).mode & 0o777, 0o755);
  assert.deepEqual(await fixture.events(), []);
  const blocked = await fixture.run([
    "start",
    unrecorded.name,
    "--worktree",
    checkout,
  ]).done;
  assert.equal(blocked.code, 1);
  assert.match(blocked.stderr, /unrecorded project label/);
  await assert.rejects(lstat(join(unrecorded.stateDir, "room.json")), /ENOENT/);
});

test(
  "concurrent starts admit one worktree, recovery refuses its owner, and cancel stops its exact project",
  { timeout: 25000 },
  async (context) => {
    const fixture = await roomFixture(context, "cancel");
    const alpha = await fixture.checkout("alpha");
    const beta = await fixture.checkout("beta");
    await fixture.prepare("alpha");
    await fixture.prepare("beta");
    const runners = [
      ["alpha", alpha, fixture.run(["start", "alpha", "--worktree", alpha])],
      ["beta", beta, fixture.run(["start", "beta", "--worktree", beta])],
    ];

    const denied = await Promise.race(
      runners.map(async ([name, , child]) => ({ name, ...(await child.done) })),
    );

    assert.equal(denied.code, 1);

    const [name, checkout, child] = runners.find(
      ([name]) => name !== denied.name,
    );

    assert.match(
      denied.stderr,
      new RegExp(`Managed room ${name} is active or needs recovery`),
    );
    const plan = roomPlan(fixture.primary, name, 0);

    const seed = await eventually(async () =>
      (await fixture.events()).find(({ args }) => args[0] === "db:seed"),
    );

    assert.equal(seed.cwd, checkout);
    assert.equal((await fixture.run(["recover", name]).done).code, 1);
    child.kill("SIGINT");
    const canceled = await child.done;
    assert.equal(canceled.code, 1);
    assert.match(canceled.stderr, /startup was canceled/);
    assert.equal(await processIdentity(seed.pid), null);
    assert.equal(
      JSON.parse((await fixture.run(["status", name]).done).stdout).state,
      "stopped",
    );
    assert.deepEqual((await fixture.readDocker()).ps, [fixture.foreign]);
    assert.ok(
      (await fixture.readDocker()).volume.find(
        ([project]) => project === plan.project,
      ),
    );
    assert.ok((await lstat(checkout)).isDirectory());
    assert.deepEqual(
      (await fixture.events())
        .filter(({ name }) => name === "supabase")
        .map(({ args }) => args),
      [["stop", "--project-id", plan.project]],
    );
  },
);

test(
  "startup failure after Supabase start cleans up and caps both private log generations",
  { timeout: 25000 },
  async (context) => {
    const fixture = await roomFixture(context, "fail");
    const checkout = await fixture.checkout("failure-checkout");
    const directory = await fixture.prepare("failure");
    const run = await fixture.run(["start", "failure", "--worktree", checkout])
      .done;
    assert.equal(run.code, 1);
    assert.match(run.stderr, /Room is failed/);
    const state = JSON.parse(await readFile(join(directory, "runtime.json")));
    assert.equal(state.supabasePending, false);
    assert.deepEqual(state.preparing, []);
    assert.deepEqual((await fixture.readDocker()).ps, [fixture.foreign]);
    assert.equal((await fixture.readDocker()).volume.length, 2);

    for (const name of ["migrations.log", "migrations.log.1"]) {
      const stat = await lstat(join(directory, name));
      assert.equal(stat.mode & 0o777, 0o600);
      assert.ok(stat.size > 0 && stat.size <= 4 * 1024 * 1024);
    }
  },
);

test(
  "runtime service exit stops the project and preserves the room registration",
  { timeout: 25000 },
  async (context) => {
    const fixture = await roomFixture(context);
    const checkout = await fixture.checkout("runtime-checkout");
    const directory = await fixture.prepare("runtime");
    const run = await fixture.run(["start", "runtime", "--worktree", checkout])
      .done;
    assert.equal(run.code, 0, run.stderr);
    assert.match(run.stdout, /"state": "ready"/);

    const service = (await fixture.events()).find(({ args }) =>
      args.includes("astro"),
    );

    process.kill(service.pid, "SIGTERM");

    const state = await eventually(async () => {
      const state = JSON.parse(await readFile(join(directory, "runtime.json")));

      return state.phase === "failed" && state;
    });

    assert.equal(state.supabasePending, false);
    assert.deepEqual((await fixture.readDocker()).ps, [fixture.foreign]);
    assert.equal(
      JSON.parse(await readFile(join(directory, "room.json"))).path,
      checkout,
    );
  },
);

test("recover uses the primary CLI for a removed checkout and ignores unrelated and stale identities", async (context) => {
  const fixture = await roomFixture(context);
  const checkout = await fixture.checkout("discarded");
  const plan = {
    ...roomPlan(fixture.primary, "stranded", 0),
    version: 2,
    path: checkout,
  };
  const directory = await fixture.prepare(plan.name);
  fixture.git(["worktree", "remove", "--force", checkout]);
  await writeFile(join(directory, "room.json"), JSON.stringify(plan));
  const observer = await processIdentity(process.pid);
  const orphan = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    {
      detached: true,
      stdio: "ignore",
    },
  );

  const orphanExited = new Promise((resolve) => orphan.once("exit", resolve));

  context.after(async () => {
    if (orphan.exitCode === null && orphan.signalCode === null)
      orphan.kill("SIGKILL");

    await orphanExited;
  });
  await writeFile(
    join(directory, "runtime.json"),
    JSON.stringify({
      phase: "starting",
      supervisor: { ...observer, started: "0" },
      children: [
        { ...observer, boot: "previous-boot" },
        await processIdentity(orphan.pid),
      ],
    }),
  );
  const docker = await fixture.readDocker();
  docker.ps.push(
    [plan.project, "stranded-db", "running"],
    [plan.project + "-other", "other-db", "running"],
  );
  docker.volume.push([plan.project, "stranded-volume"]);
  await writeFile(fixture.dockerFile, JSON.stringify(docker));
  const result = await fixture.run(["recover", plan.name]).done;
  assert.equal(result.code, 0, result.stderr);
  const status = JSON.parse(result.stdout);
  assert.equal(status.state, "worktree unavailable");
  assert.equal(status.runtime.recordedPhase, "stopped");
  assert.equal(await processIdentity(orphan.pid), null);
  assert.deepEqual((await fixture.readDocker()).ps, [
    fixture.foreign,
    [plan.project + "-other", "other-db", "running"],
  ]);
  assert.deepEqual((await fixture.readDocker()).volume, docker.volume);
  assert.deepEqual(
    await fixture
      .events()
      .then((events) => events.map(({ args, cwd }) => ({ args, cwd }))),
    [{ args: ["stop", "--project-id", plan.project], cwd: fixture.primary }],
  );
});
