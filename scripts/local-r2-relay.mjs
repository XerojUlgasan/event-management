import { execFileSync } from "node:child_process";
import { createServer, request } from "node:http";
import { isIPv4 } from "node:net";

export const s3Path = "/cdn-cgi/local/r2/s3";

export function supabaseGateway(project) {
  let gateway;

  try {
    gateway = execFileSync(
      "docker",
      [
        "network",
        "inspect",
        `supabase_network_${project}`,
        "--format",
        "{{(index .IPAM.Config 0).Gateway}}",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    throw new Error(
      "Start local Supabase for Edge, or use pnpm r2:dev --loopback for Node.",
    );
  }

  if (!isIPv4(gateway))
    throw new Error("The Supabase bridge needs an IPv4 gateway.");

  return gateway;
}

export function createRelay(port) {
  const origin = `http://127.0.0.1:${port}`;

  return createServer((incoming, outgoing) => {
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
}
