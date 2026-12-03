import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));

const directory = join(root, ".scratch/local-r2");

const envFile = join(directory, ".env.r2.local");

const configFile = join(directory, "wrangler.json");

const port = 8787;
const loopback = "127.0.0.1";

const origin = `http://${loopback}:${port}`;

const s3Path = "/cdn-cgi/local/r2/s3";
const bucket = "salikha-local";

let gateway;

try {
  gateway = execFileSync(
    "docker",
    [
      "network",
      "inspect",
      "supabase_network_clemora",
      "--format",
      "{{(index .IPAM.Config 0).Gateway}}",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
} catch {
  throw new Error("Start local Supabase before running pnpm r2:dev.");
}

if (!isIPv4(gateway))
  throw new Error("The Supabase bridge needs an IPv4 gateway.");

mkdirSync(directory, { recursive: true, mode: 0o700 });

const stored = existsSync(envFile)
  ? parseEnv(readFileSync(envFile, "utf8"))
  : {};

const accessKeyId = stored.R2_ACCESS_KEY_ID ?? randomBytes(16).toString("hex");

const secretAccessKey =
  stored.R2_SECRET_ACCESS_KEY ?? randomBytes(32).toString("hex");

writeFileSync(
  envFile,
  [
    `S3_API_URL=http://${gateway}:${port}${s3Path}`,
    `R2_ACCESS_KEY_ID=${accessKeyId}`,
    `R2_SECRET_ACCESS_KEY=${secretAccessKey}`,
    `R2_BUCKET_NAME=${bucket}`,
    "R2_OBJECT_PREFIX=",
    "",
  ].join("\n"),
  { mode: 0o600 },
);

writeFileSync(
  join(directory, "worker.mjs"),
  "export default { fetch: () => new Response(null, { status: 404 }) };\n",
);
writeFileSync(
  configFile,
  JSON.stringify({
    name: "salikha-local-r2",
    main: "worker.mjs",
    compatibility_date: "2026-11-17",
    r2_buckets: [
      {
        binding: "BUCKET",
        bucket_name: bucket,
        local_dev: {
          experimental_s3_credentials: { accessKeyId, secretAccessKey },
        },
      },
    ],
  }),
  { mode: 0o600 },
);

const relay = createServer((incoming, outgoing) => {
  const target = new URL(incoming.url, origin);

  if (
    target.origin !== origin ||
    (target.pathname !== s3Path && !target.pathname.startsWith(`${s3Path}/`))
  ) {
    outgoing.writeHead(404).end();

    return;
  }

  const upstream = request(
    target,
    {
      method: incoming.method,
      headers: { ...incoming.headers, host: target.host },
    },
    (response) => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    },
  );

  upstream.on("error", () => {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502).end();
  });
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
});

relay.listen(port, gateway);
await once(relay, "listening");

const wrangler = spawn(
  "pnpm",
  [
    "--filter",
    "@event-management/web",
    "exec",
    "wrangler",
    "dev",
    "--config",
    configFile,
    "--persist-to",
    join(directory, "state"),
    "--ip",
    loopback,
    "--port",
    String(port),
    "--inspector-port",
    "0",
    "--local",
    "--show-interactive-dev-session=false",
  ],
  {
    cwd: root,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    stdio: "inherit",
  },
);

const stop = () => wrangler.kill();

process.once("SIGTERM", stop);
process.once("SIGINT", stop);
console.log(`Local R2 settings: ${envFile}`);

try {
  const [code] = await once(wrangler, "exit");
  process.exitCode = code ?? 0;
} finally {
  relay.close();
}
