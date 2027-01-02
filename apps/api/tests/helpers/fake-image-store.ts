// Start before importing the app; change controls during tests and await cleanup() in after().
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { localR2Fetch, r2Fixture } from "./r2-fixture.js";
import { setTestConfig } from "./set-test-config.js";

export async function createFakeImageStore() {
  const images = new Map<string, { bytes: Buffer; contentType: string }>();
  const controls: {
    failDeletes: boolean;
    failWrites: boolean;
    missingGetWithCode: boolean;
    beforeGet?: { path: string; callback: () => Promise<void> };
  } = { failDeletes: false, failWrites: false, missingGetWithCode: false };

  const server = createServer(async (req, res) => {
    const path = req.url!.split("?")[0]!;

    if (req.method === "PUT") {
      const chunks: Buffer[] = [];

      for await (const chunk of req) chunks.push(Buffer.from(chunk));

      if (controls.failWrites) {
        res.statusCode = 503;
        res.end();

        return;
      }

      if (images.has(path) && req.headers["if-none-match"] === "*") {
        res.statusCode = 412;
        res.end();

        return;
      }

      images.set(path, {
        bytes: Buffer.concat(chunks),
        contentType: String(req.headers["content-type"]),
      });
      res.end();
    } else if (req.method === "DELETE") {
      if (controls.failDeletes) res.statusCode = 403;
      else {
        images.delete(path);
        res.statusCode = 204;
      }

      res.end();
    } else {
      if (controls.beforeGet?.path === path) {
        const callback = controls.beforeGet.callback;
        controls.beforeGet = undefined;
        await callback();
      }

      const image = images.get(path);

      if (!image) {
        res.statusCode = 404;

        if (controls.missingGetWithCode) {
          res.setHeader("Content-Type", "application/xml");
          res.end("<Error><Code>NoSuchKey</Code></Error>");
        } else res.end();
      } else {
        res.setHeader("Content-Type", image.contentType);
        const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);

        if (range) {
          const start = Number(range[1]),
            end = Number(range[2]);
          res.statusCode = 206;
          res.setHeader(
            "Content-Range",
            `bytes ${start}-${end}/${image.bytes.length}`,
          );
          res.setHeader("Content-Length", end - start + 1);
          res.end(image.bytes.subarray(start, end + 1));
        } else {
          res.setHeader("Content-Length", image.bytes.length);
          res.end(image.bytes);
        }
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  setTestConfig({ ...r2Fixture, GEOAPIFY_API_KEY: undefined });
  globalThis.fetch = localR2Fetch(`http://127.0.0.1:${address.port}`);

  return {
    images,
    controls,
    async cleanup() {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
